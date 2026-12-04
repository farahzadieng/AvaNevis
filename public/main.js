import { resampleAudio, audioToMono, mergeAudio, formatTime } from './audio-utils.js';
import { buildPrompt, chatEndpoint, requestRewrite } from './rewrite.js';

const $ = id => document.getElementById(id);
const dialog = $('settingsDialog');
const tabs = [$('liveTab'), $('fileTab')];
const number = new Intl.NumberFormat('fa-IR');
const apiStorageKey = 'avanevis-rewrite-connection';
let apiConfig = readApiConfig();
let rewriteRequest;
let proposal;
const supportedAudio = /\.(mp3|wav|m4a)$/i;
const fileSize = new Intl.NumberFormat('fa-IR', { maximumFractionDigits: 1 });
const state = {
  worker: null, modelReady: false, modelLoad: null, settingsOpener: null,
  mode: 'live', phase: 'idle', selectedFile: null, capture: null,
  conversion: null, jobId: 0, previousText: null
};

const offlineReady = registerOfflineCache();
let toastTimer;

function registerOfflineCache() {
  if (!window.isSecureContext || !('serviceWorker' in navigator)) return;
  const serviceWorker = navigator.serviceWorker;
  return new Promise(resolve => {
    const finish = () => {
      clearTimeout(timeout);
      serviceWorker.removeEventListener('controllerchange', finish);
      resolve();
    };
    const timeout = setTimeout(finish, 3000);
    serviceWorker.addEventListener('controllerchange', finish);
    serviceWorker.register(new URL('./service-worker.js', import.meta.url)).catch(error => {
      console.warn('Offline cache unavailable', error);
      finish();
    });
    if (serviceWorker.controller) finish();
  });
}

function notify(message) {
  const toast = $('toast');
  clearTimeout(toastTimer);
  toast.textContent = message;
  toast.classList.add('show');
  toastTimer = setTimeout(() => toast.classList.remove('show'), 3600);
}

function setStatus(message, tone = '') {
  const status = $('processingState');
  status.textContent = message;
  status.dataset.tone = tone;
  const mobileStatus = $('mobileStatus');
  mobileStatus.textContent = message;
  mobileStatus.dataset.tone = tone;
  mobileStatus.hidden = !message;
}

function updateControls() {
  const { phase, mode, modelReady, modelLoad } = state;
  const busy = phase !== 'idle';
  $('recordButton').disabled = busy && phase !== 'recording';
  $('recordLabel').textContent = phase === 'recording' ? 'توقف ضبط' : 'شروع ضبط';
  $('recordIcon').setAttribute('href', phase === 'recording' ? '#i-stop' : '#i-mic');
  $('liveMode').classList.toggle('recording', phase === 'recording');
  $('transcribeFile').disabled = !state.selectedFile || busy;
  $('chooseFile').disabled = busy;
  $('clearFile').disabled = busy;
  $('modelIndicatorText').textContent = modelReady
    ? 'مدل فارسی TinyASR آماده است'
    : modelLoad ? 'در حال آماده‌سازی مدل فارسی…' : 'مدل فارسی TinyASR';
  $('setupModel').hidden = modelReady;
  $('setupModel').disabled = Boolean(modelLoad);
  $('prepareLocalModel').disabled = Boolean(modelReady || modelLoad);
  for (const tab of tabs) {
    const selected = tab.id === `${mode}Tab`;
    tab.setAttribute('aria-selected', String(selected));
    tab.setAttribute('aria-disabled', String(busy && !selected));
    tab.tabIndex = selected ? 0 : -1;
    $(tab.getAttribute('aria-controls')).hidden = !selected;
  }
  updateRewriteControls();
}

function setPhase(phase, message) {
  state.phase = phase;
  if (message) setStatus(message);
  updateControls();
}

function setMode(tab) {
  if (state.phase !== 'idle') return;
  state.mode = tab === tabs[0] ? 'live' : 'file';
  updateControls();
  tab.focus();
}

function handleTabKey(event) {
  const index = tabs.indexOf(event.currentTarget);
  const next = {
    ArrowLeft: (index + 1) % tabs.length,
    ArrowRight: (index + tabs.length - 1) % tabs.length,
    Home: 0,
    End: tabs.length - 1
  }[event.key];
  if (next === undefined) return;
  event.preventDefault();
  setMode(tabs[next]);
}

function updateWordCount() {
  const text = $('transcript').value;
  const words = text.trim().split(/\s+/u).filter(Boolean).length;
  $('wordCount').textContent = `${number.format(words)} واژه`;
  $('copyButton').disabled = !words;
  $('clearText').disabled = !text;
  $('undoText').hidden = state.previousText === null;
  updateRewriteControls();
}

function setText(value) {
  $('transcript').value = value;
  updateWordCount();
}

function showSettings(opener) {
  if (dialog.open) return;
  state.settingsOpener = opener;
  $('apiURL').value = apiConfig.baseURL;
  $('apiKey').value = apiConfig.apiKey;
  $('apiModel').value = apiConfig.model;
  dialog.showModal();
}

function trapDialogFocus(event) {
  if (event.key !== 'Tab') return;
  const controls = [...dialog.querySelectorAll('button:enabled, input, a[href]')]
    .filter(control => control.getClientRects().length);
  const first = controls[0];
  const last = controls.at(-1);
  const focused = document.activeElement;
  if (event.shiftKey && (focused === first || focused === $('modalTitle'))) {
    event.preventDefault();
    last.focus();
  } else if (!event.shiftKey && focused === last) {
    event.preventDefault();
    first.focus();
  }
}

function setModelStatus(text, progress = null) {
  const status = $('modelSettingsStatus');
  if (status.textContent !== text) status.textContent = text;
  const bar = $('downloadBar');
  bar.hidden = progress === null;
  if (Number.isFinite(progress)) bar.value = progress;
  else bar.removeAttribute('value');
}

function finishModelLoad(error) {
  const pending = state.modelLoad;
  if (!pending) return;
  state.modelLoad = null;
  state.modelReady = !error;
  const message = error ? 'آماده‌سازی مدل فارسی انجام نشد. اتصال، فضای مرورگر یا پشتیبانی WebAssembly را بررسی کن.'
    : 'مدل فارسی آماده است.';
  if (error) {
    console.warn(error);
    state.worker?.terminate();
    state.worker = null;
  }
  setModelStatus(message);
  if (state.phase === 'idle') setStatus(message, error ? 'error' : '');
  updateControls();
  pending.resolve(!error);
}

async function prepareModel() {
  if (state.modelReady) return true;
  if (state.modelLoad) return state.modelLoad.promise;
  let resolve;
  const promise = new Promise(done => { resolve = done; });
  state.modelLoad = { promise, resolve };
  setModelStatus('در حال دریافت مدل فارسی…', NaN);
  updateControls();
  await offlineReady;
  try {
    const worker = new Worker(new URL('./inference.worker.js', import.meta.url), { type: 'module' });
    state.worker = worker;
    worker.onmessage = ({ data }) => onWorkerMessage(data);
    worker.onerror = ({ message }) => {
      if (state.modelLoad) finishModelLoad(message || 'Worker error');
      else {
        worker.terminate();
        state.worker = null;
        state.modelReady = false;
        setModelStatus('موتور آماده نیست. دوباره تلاش کن.');
        if (state.conversion) finishConversion('error');
        else updateControls();
      }
    };
    worker.postMessage({ type: 'load' });
  } catch (error) {
    finishModelLoad(error);
  }
  return promise;
}

function onWorkerMessage(data) {
  switch (data.type) {
    case 'download': {
      const percentage = data.total ? Math.min(100, data.received * 100 / data.total) : NaN;
      setModelStatus('در حال دریافت مدل فارسی…', percentage);
      break;
    }
    case 'initializing':
      setModelStatus('در حال راه‌اندازی موتور محلی…', NaN);
      break;
    case 'ready':
      finishModelLoad();
      break;
    case 'error':
      finishModelLoad(data.message || 'TinyASR initialization failed');
      break;
    case 'progress':
      if (state.conversion?.id === data.id) {
        const percent = Math.floor(Math.max(0, Math.min(1, data.fraction)) * 100);
        if (percent > state.conversion.percent) {
          state.conversion.percent = percent;
          setStatus(`در حال تبدیل گفتار… ${number.format(percent)}٪`);
        }
      }
      break;
    case 'result':
    case 'job-error':
      if (state.conversion?.id === data.id) finishConversion(data.type, data.text);
      break;
  }
}

function startConversion(samples, replaceText) {
  if (!samples.length) {
    setPhase('idle');
    setStatus('صدایی برای تبدیل پیدا نشد.', 'error');
    return;
  }
  const id = ++state.jobId;
  state.conversion = { id, replaceText, percent: 0 };
  setPhase('converting', 'در حال تبدیل گفتار…');
  state.worker.postMessage({ type: 'transcribe', id, audio: samples.buffer }, [samples.buffer]);
}

function finishConversion(type, text) {
  const replace = state.conversion.replaceText;
  state.conversion = null;
  setPhase('idle');
  if (type !== 'result') {
    setStatus('تبدیل انجام نشد. دوباره تلاش کن یا فایل صوتی دیگری را امتحان کن.', 'error');
  } else if (!text?.trim()) {
    setStatus('گفتاری در این صدا تشخیص داده نشد.', 'error');
  } else {
    const current = $('transcript').value;
    if (replace && current) state.previousText = current;
    setText([replace ? '' : current.trim(), text.trim()].filter(Boolean).join(' '));
    setStatus('تبدیل انجام شد. می‌توانی متن را ویرایش، کپی یا بازنویسی کنی.');
  }
}

function updateRecordingWave(capture, frame) {
  if (!capture.animate) return;
  for (let i = 0; i < frame.length; i += 8) {
    capture.energy += frame[i] ** 2;
    capture.samples++;
  }
  const now = performance.now();
  if (now - capture.lastMeter < 65) return;
  const level = Math.min(1, .21 + Math.sqrt(capture.energy / capture.samples) * 6);
  capture.lastMeter = now;
  capture.energy = 0;
  capture.samples = 0;
  capture.level += (level - capture.level) * .42;
  capture.bars.forEach((bar, i) => {
    const distance = Math.abs(i - (capture.bars.length - 1) / 2);
    bar.style.setProperty('--signal', Math.max(.2, capture.level - distance * .07));
  });
}


async function releaseCapture(capture) {
  capture.stream?.getTracks().forEach(track => track.stop());
  if (capture.context) await capture.context.close().catch(console.warn);
}

async function beginRecording() {
  if (!navigator.mediaDevices?.getUserMedia) {
    setStatus('میکروفون در این مرورگر یا نشانی در دسترس نیست. فایل صوتی انتخاب کن.', 'error');
    return;
  }
  setPhase('permission', 'در انتظار اجازهٔ دسترسی به میکروفون…');
  const capture = {
    stream: null, context: null, frames: [], timer: null, level: .2, energy: 0, samples: 0, lastMeter: 0,
    animate: !matchMedia('(prefers-reduced-motion: reduce)').matches,
    bars: [...$('liveMode').querySelectorAll('.waveform span')]
  };
  try {
    capture.stream = await navigator.mediaDevices.getUserMedia({ audio: { echoCancellation: true, noiseSuppression: true, channelCount: 1 } });
    const Audio = window.AudioContext || window.webkitAudioContext;
    capture.context = new Audio();
    await capture.context.resume();
    await capture.context.audioWorklet.addModule(new URL('./audio.worklet.js', import.meta.url));
    const source = capture.context.createMediaStreamSource(capture.stream);
    const processor = new AudioWorkletNode(capture.context, 'pcm-stream-processor');
    const mute = capture.context.createGain();
    mute.gain.value = 0;
    source.connect(processor).connect(mute).connect(capture.context.destination);
    processor.port.onmessage = ({ data }) => {
      capture.frames.push(data);
      updateRecordingWave(capture, data);
    };
    capture.processor = processor;
    state.capture = capture;
    const startedAt = performance.now();
    const timer = $('recordTimer');
    const updateTimer = () => {
      timer.textContent = formatTime((performance.now() - startedAt) / 1000)
        .replace(/[0-9]/g, digit => number.format(Number(digit)));
    };
    updateTimer();
    timer.hidden = false;
    capture.timer = setInterval(updateTimer, 350);
    $('recordSubtitle').textContent = 'با توقف ضبط، تبدیل آغاز می‌شود.';
    setPhase('recording', 'در حال ضبط صدا…');
    $('recordButton').focus();
  } catch (error) {
    await releaseCapture(capture);
    setPhase('idle');
    setStatus(error.name === 'NotAllowedError'
      ? 'دسترسی به میکروفون رد شد. مجوز را در مرورگر فعال کن یا فایل صوتی انتخاب کن.'
      : 'ضبط صدا ممکن نشد. میکروفون را بررسی کن یا فایل صوتی انتخاب کن.', 'error');
    $('recordButton').focus();
  }
}

async function stopRecording() {
  const capture = state.capture;
  setPhase('preparing', 'در حال آماده‌سازی ضبط…');
  clearInterval(capture.timer);
  $('recordTimer').hidden = true;
  $('recordSubtitle').textContent = 'تبدیل پس از توقف ضبط شروع می‌شود.';
  try {
    await new Promise(resolve => setTimeout(resolve, 100));
    capture.processor.port.onmessage = null;
    const rate = capture.context.sampleRate;
    await releaseCapture(capture);
    const samples = resampleAudio(mergeAudio(capture.frames), rate);
    capture.frames.length = 0;
    await prepareAndConvert(samples, true);
  } catch (error) {
    console.error(error);
    setPhase('idle');
    setStatus('آماده‌سازی ضبط با خطا مواجه شد. دوباره ضبط کن.', 'error');
  } finally {
    state.capture = null;
  }
}

function selectFile(file) {
  if (!file || state.phase !== 'idle') return;
  if (!supportedAudio.test(file.name) && !/^audio\/(mpeg|wav|x-wav|wave|mp4|x-m4a)$/i.test(file.type)) {
    setStatus('یک فایل MP3، WAV یا M4A انتخاب کن.', 'error');
    return;
  }
  state.selectedFile = file;
  $('selectedFile').hidden = false;
  $('selectedFileName').textContent = file.name;
  $('selectedFileSize').textContent = `${fileSize.format(file.size / 1024 ** 2)} مگابایت`;
  setStatus('فایل انتخاب شد. برای شروع، «تبدیل فایل به متن» را بزن.');
  updateControls();
}

async function transcribeFile() {
  if (!state.selectedFile || state.phase !== 'idle') return;
  setPhase('preparing', 'در حال خواندن فایل صوتی…');
  let context;
  try {
    const Audio = window.AudioContext || window.webkitAudioContext;
    context = new Audio();
    const decoded = await context.decodeAudioData(await state.selectedFile.arrayBuffer());
    const mono = resampleAudio(audioToMono(decoded), decoded.sampleRate);
    await context.close().catch(console.warn);
    context = null;
    await prepareAndConvert(mono, false);
  } catch (error) {
    console.error(error);
    setPhase('idle');
    setStatus('مرورگر نتوانست این فایل را بخواند. سلامت فایل را بررسی کن یا نسخهٔ WAV را امتحان کن.', 'error');
  } finally {
    if (context) await context.close().catch(console.warn);
  }
}

async function prepareAndConvert(samples, replaceText) {
  if (!state.modelReady) setStatus('در حال آماده‌سازی مدل فارسی…');
  if (await prepareModel()) {
    startConversion(samples, replaceText);
  } else {
    setPhase('idle');
    setStatus('مدل فارسی آماده نشد. دوباره تلاش کن.', 'error');
  }
}

async function copyValue(value, message) {
  if (!value.trim()) return;
  try {
    await navigator.clipboard.writeText(value);
    notify(message);
  } catch {
    const temporary = document.createElement('textarea');
    temporary.value = value;
    temporary.className = 'clipboard-buffer';
    document.body.append(temporary);
    const previous = document.activeElement;
    temporary.select();
    const copied = document.execCommand('copy');
    temporary.remove();
    previous?.focus();
    notify(copied ? message : 'مرورگر اجازهٔ کپی نداد.');
  }
}

function readApiConfig() {
  try {
    const stored = JSON.parse(localStorage.getItem(apiStorageKey));
    return { baseURL: stored?.baseURL || '', model: stored?.model || '', needsKey: Boolean(stored?.needsKey), apiKey: '' };
  } catch {
    return { baseURL: '', model: '', needsKey: false, apiKey: '' };
  }
}

function saveApiSettings(event) {
  event.preventDefault();
  const baseURL = $('apiURL').value.trim();
  const model = $('apiModel').value.trim();
  const apiKey = $('apiKey').value.trim();
  try {
    chatEndpoint(baseURL);
    if (!model) throw new Error('نام مدل را وارد کن.');
  } catch (error) {
    $('apiStatus').textContent = error instanceof TypeError ? 'Base URL معتبر را وارد کن.' : error.message;
    return;
  }
  apiConfig = { baseURL, model, apiKey, needsKey: Boolean(apiKey) };
  try {
    localStorage.setItem(apiStorageKey, JSON.stringify({ baseURL, model, needsKey: apiConfig.needsKey }));
    $('apiStatus').textContent = 'اتصال ذخیره شد.';
  } catch {
    $('apiStatus').textContent = 'اتصال برای همین صفحه آماده است.';
  }
}

function clearApiSettings() {
  try { localStorage.removeItem(apiStorageKey); } catch (error) { console.warn(error); }
  apiConfig = { baseURL: '', model: '', apiKey: '', needsKey: false };
  $('apiSettings').reset();
  $('apiStatus').textContent = 'اتصال پاک شد.';
}

function updateRewriteControls() {
  const hasText = Boolean($('transcript').value.trim());
  $('copyPrompt').disabled = !hasText;
  $('rewriteText').disabled = !hasText || Boolean(rewriteRequest) || state.phase !== 'idle';
  $('cancelRewrite').hidden = !rewriteRequest;
  $('applyRewrite').disabled = state.phase !== 'idle';
}

function discardRewrite() {
  proposal = null;
  $('rewritePreview').hidden = true;
  $('suggestedText').value = '';
}

async function rewriteText() {
  if (!apiConfig.baseURL || !apiConfig.model || (apiConfig.needsKey && !apiConfig.apiKey)) {
    showSettings($('rewriteText'));
    $('apiStatus').textContent = 'برای ارسال متن، اتصال API را کامل کن.';
    $('apiURL').focus();
    return;
  }
  const source = $('transcript').value;
  const tone = $('rewriteTone').value;
  const status = $('rewriteStatus');
  const controller = new AbortController();
  rewriteRequest = controller;
  discardRewrite();
  let timedOut = false;
  const timeout = setTimeout(() => { timedOut = true; controller.abort(); }, 90000);
  status.textContent = 'در حال ارسال متن و دریافت بازنویسی…';
  updateRewriteControls();
  try {
    const revised = await requestRewrite(apiConfig, source, tone, controller.signal);
    if ($('transcript').value !== source) {
      status.textContent = 'متن هنگام بازنویسی تغییر کرد. برای متن تازه دوباره درخواست بده.';
      return;
    }
    proposal = { source, revised };
    $('suggestedText').value = revised;
    $('rewritePreview').hidden = false;
    status.textContent = 'بازنویسی آماده است. پیش از جایگزینی، پیشنهاد را بخوان.';
  } catch (error) {
    status.textContent = timedOut ? 'پاسخ سرویس طول کشید. دوباره امتحان کن.'
      : controller.signal.aborted ? 'درخواست لغو شد.'
      : error instanceof TypeError ? 'اتصال برقرار نشد. اینترنت، نشانی و پشتیبانی CORS سرویس را بررسی کن.'
      : error.message;
  } finally {
    clearTimeout(timeout);
    rewriteRequest = null;
    updateRewriteControls();
  }
}

function applyRewrite() {
  if (!proposal || state.phase !== 'idle') return;
  const field = $('transcript');
  if (field.value !== proposal.source) {
    $('rewriteStatus').textContent = 'متن اصلی تغییر کرده است. برای نسخهٔ تازه دوباره درخواست بده.';
    discardRewrite();
    return;
  }
  state.previousText = field.value;
  setText(proposal.revised);
  discardRewrite();
  field.focus();
  $('rewriteStatus').textContent = 'متن بازنویسی‌شده جایگزین شد.';
}


function bootstrap() {
  $('changeModel').addEventListener('click', () => showSettings($('changeModel')));
  for (const button of [$('setupModel'), $('prepareLocalModel')]) {
    button.addEventListener('click', prepareModel);
  }
  dialog.addEventListener('keydown', trapDialogFocus);
  dialog.addEventListener('close', () => {
    const opener = state.settingsOpener;
    const focused = document.activeElement;
    if (focused === document.body || dialog.contains(focused)) opener?.focus();
  });
  $('apiSettings').addEventListener('submit', saveApiSettings);
  $('clearApi').addEventListener('click', clearApiSettings);
  $('copyPrompt').addEventListener('click', () =>
    copyValue(buildPrompt($('transcript').value, $('rewriteTone').value), 'پرامپت کپی شد.'));
  $('rewriteText').addEventListener('click', rewriteText);
  $('cancelRewrite').addEventListener('click', () => rewriteRequest?.abort());
  $('applyRewrite').addEventListener('click', applyRewrite);
  $('discardRewrite').addEventListener('click', () => {
    discardRewrite();
    $('rewriteStatus').textContent = 'پیشنهاد کنار گذاشته شد.';
    $('rewriteText').focus();
  });
  for (const tab of tabs) {
    tab.addEventListener('click', () => setMode(tab));
    tab.addEventListener('keydown', handleTabKey);
  }
  $('recordButton').addEventListener('click', () => {
    if (state.phase === 'recording') stopRecording();
    else if (state.phase === 'idle') beginRecording();
  });
  const picker = $('audioFile');
  $('chooseFile').addEventListener('click', () => picker.click());
  picker.addEventListener('change', () => {
    selectFile(picker.files[0]);
    picker.value = '';
  });
  $('clearFile').addEventListener('click', () => {
    state.selectedFile = null;
    $('selectedFile').hidden = true;
    setStatus('فایل برداشته شد.');
    updateControls();
    $('chooseFile').focus();
  });
  const dropzone = $('dropzone');
  dropzone.addEventListener('dragover', event => {
    event.preventDefault();
    if (state.phase === 'idle') dropzone.classList.add('drag-over');
  });
  dropzone.addEventListener('dragleave', () => dropzone.classList.remove('drag-over'));
  dropzone.addEventListener('drop', event => {
    event.preventDefault();
    dropzone.classList.remove('drag-over');
    selectFile(event.dataTransfer.files[0]);
  });
  $('transcribeFile').addEventListener('click', transcribeFile);
  $('copyButton').addEventListener('click', () => copyValue($('transcript').value.trim(), 'متن کپی شد.'));
  $('clearText').addEventListener('click', () => {
    state.previousText = $('transcript').value;
    setText('');
    $('undoText').focus();
    notify('متن پاک شد.');
  });
  $('undoText').addEventListener('click', () => {
    const previous = state.previousText;
    state.previousText = null;
    setText(previous);
    $('transcript').focus();
    notify('متن بازگردانده شد.');
  });
  $('transcript').addEventListener('input', () => {
    state.previousText = null;
    updateWordCount();
  });
  updateControls();
  offlineReady?.then(async () => {
    try {
      if (await caches.match(new URL('./models/tinyasr/en-fa.tzf.gz', import.meta.url))) prepareModel();
    } catch (error) {
      console.warn(error);
    }
  });
  try {
    localStorage.removeItem('avanevis-last-model');
    localStorage.removeItem('avanevis-installed-models-v0.1');
  } catch (error) {
    console.warn(error);
  }
}

bootstrap();
