import { MODELS, getModel } from './model-registry.js';
import { chooseStartupModel, modelPreference } from './model-startup.js';
import { markInstalled, removeModels, reconcileInstalled, inspectCachedWeights } from './model-cache.js';
import { resampleLinear, audioToMono, splitIntoChunks, recordingToChunks, formatTime } from './audio-utils.js';

const $ = id => document.getElementById(id);
const dialog = $('modelOverlay');
const tabs = [$('liveTab'), $('fileTab')];
const number = new Intl.NumberFormat('fa-IR');
const modelKey = 'avanevis-last-model';
const supportedAudio = /\.(mp3|wav|m4a)$/i;
const fileSize = new Intl.NumberFormat('fa-IR', { maximumFractionDigits: 1 });
const state = {
  worker: null, modelId: null, loadingId: null, modelTimer: null, removing: false,
  modelOrder: modelPreference(), installed: {}, starting: true, modelOpener: null,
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
    serviceWorker.register('/service-worker.js').catch(error => {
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
  const { phase, mode, starting, loadingId, modelId, removing } = state;
  const busy = phase !== 'idle';
  const modelBusy = starting || Boolean(loadingId) || removing;
  $('recordButton').disabled = modelBusy || (busy && phase !== 'recording');
  $('recordLabel').textContent = phase === 'recording' ? 'توقف ضبط' : 'شروع ضبط';
  $('recordIcon').setAttribute('href', phase === 'recording' ? '#i-stop' : '#i-mic');
  $('liveMode').classList.toggle('recording', phase === 'recording');
  $('transcribeFile').disabled = !state.selectedFile || busy || modelBusy;
  $('chooseFile').disabled = busy;
  $('clearFile').disabled = busy;
  $('modelIndicatorText').dir = modelId && !loadingId ? 'ltr' : 'rtl';
  $('modelIndicatorText').textContent = loadingId
    ? 'در حال آماده‌سازی مدل…'
    : modelId ? getModel(modelId).name : starting ? 'در حال بررسی مدل‌های ذخیره‌شده…' : 'مدل آماده نیست';
  $('setupModel').hidden = Boolean(modelId) || starting;
  $('setupModel').textContent = loadingId ? 'وضعیت دانلود' : 'آماده‌سازی مدل';
  for (const tab of tabs) {
    const selected = tab.id === `${mode}Tab`;
    tab.setAttribute('aria-selected', String(selected));
    tab.setAttribute('aria-disabled', String(busy && !selected));
    tab.tabIndex = selected ? 0 : -1;
    $(tab.getAttribute('aria-controls')).hidden = !selected;
  }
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
}

function setText(value) {
  $('transcript').value = value;
  updateWordCount();
}

function showModels(opener) {
  if (dialog.open) return;
  if (state.phase !== 'idle') {
    notify('پس از پایان ضبط یا تبدیل، می‌توانی مدل‌ها را مدیریت کنی.');
    return;
  }
  state.modelOpener = opener;
  renderModels();
  dialog.showModal();
}

function trapDialogFocus(event) {
  if (event.key !== 'Tab') return;
  const controls = [...dialog.querySelectorAll('button:enabled, summary')]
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

function renderModel(model, recommended) {
  const active = state.modelId === model.id && !state.loadingId;
  const saved = Boolean(state.installed[model.id]);
  const working = state.phase !== 'idle' || state.loadingId || state.starting || state.removing;
  const action = active ? '' : `<button type="button" class="button ${recommended ? 'primary' : ''}" data-model="${model.id}" ${working ? 'disabled' : ''}>${saved ? 'فعال کردن مدل' : 'دانلود و فعال‌سازی'}</button>`;
  const remove = saved
    ? `<button type="button" class="button quiet danger" data-delete="${model.id}" aria-label="حذف ${model.name}" ${working ? 'disabled' : ''}>حذف مدل</button>`
    : '';
  const status = active ? 'فعال' : saved ? 'دانلودشده' : '';
  return `<article class="model-card glass ${active ? 'is-active' : ''}">
    <div class="model-card-top"><h3><bdi>${model.name}</bdi></h3>${recommended ? '<span class="tag">پیشنهاد برای دستگاهت</span>' : ''}</div>
    <p class="hint">${model.description}</p>
    <p class="hint">${model.size}${status ? ` · <span class="model-state">${status}</span>` : ''}</p>
    ${action || remove ? `<div class="model-action-row">${action}${remove}</div>` : ''}
  </article>`;
}

function renderModels() {
  const focused = document.activeElement;
  const selector = focused?.dataset.model ? `[data-model="${focused.dataset.model}"]`
    : focused?.dataset.delete ? `[data-delete="${focused.dataset.delete}"]` : null;
  const [recommended, ...other] = state.modelOrder;
  $('recommendedModel').innerHTML = renderModel(getModel(recommended), true);
  $('modelGrid').innerHTML = other.map(id => renderModel(getModel(id), false)).join('');
  $('settingsFoot').hidden = !Object.keys(state.installed).length;
  $('removeAllModels').disabled = Boolean(state.loadingId || state.removing || state.phase !== 'idle');
  if (dialog.open && selector) (dialog.querySelector(`${selector}:enabled`) || $('modalTitle')).focus();
}

function showDownload(message, showProgress = false) {
  $('downloadBox').hidden = false;
  $('downloadMessage').textContent = message;
  $('downloadProgress').hidden = !showProgress;
  $('downloadBar').removeAttribute('value');
  $('downloadPercent').textContent = '';
  $('downloadFile').textContent = '';
}

function createWorker() {
  if (state.worker) return;
  const worker = new Worker('/inference.worker.js', { type: 'module' });
  worker.addEventListener('message', onWorkerMessage);
  worker.addEventListener('error', error => {
    if (state.worker !== worker) return;
    worker.terminate();
    state.worker = null;
    state.modelId = null;
    if (state.loadingId) {
      finishModelLoad(null, 'راه‌اندازی موتور ممکن نشد. اتصال و پشتیبانی مرورگر را بررسی کن.');
    } else if (state.conversion) {
      state.conversion.failures++;
      state.conversion.parts.length = 0;
      finishConversion();
    } else {
      setStatus('موتور آماده نیست. مدل را دوباره فعال کن.', 'error');
    }
    updateControls();
    renderModels();
    console.error(error);
  });
  state.worker = worker;
}

async function loadModel(id) {
  if (state.loadingId || state.removing || state.phase !== 'idle') return;
  state.loadingId = id;
  showDownload(state.installed[id] ? 'در حال آماده‌سازی مدل ذخیره‌شده…' : 'در حال آماده‌سازی دانلود مدل…');
  setStatus('در حال آماده‌سازی مدل…');
  updateControls();
  renderModels();
  await offlineReady;
  try {
    createWorker();
    state.modelTimer = setTimeout(() => {
      $('downloadMessage').textContent = 'آماده‌سازی مدل بیشتر از معمول طول کشیده است.';
    }, 180000);
    state.worker.postMessage({ type: 'load', modelId: id, preferredDevice: navigator.gpu ? 'webgpu' : 'wasm' });
  } catch (error) {
    console.error(error);
    finishModelLoad(null, 'راه‌اندازی موتور ممکن نشد. سازگاری مرورگر را بررسی کن.');
  }
}

function finishModelLoad(id, message) {
  clearTimeout(state.modelTimer);
  state.loadingId = null;
  state.modelId = id;
  if (id) {
    localStorage.setItem(modelKey, id);
    const message = 'مدل آماده است. می‌توانی ضبط یا تبدیل را شروع کنی.';
    if (dialog.open) showDownload(message);
    else $('downloadBox').hidden = true;
    setStatus(message);
    inspectCachedWeights(getModel(id)).then(audit => {
      if (!audit.complete || state.modelId !== id) return;
      markInstalled(id);
      state.installed[id] = true;
      renderModels();
    }).catch(console.warn);
  } else {
    showDownload(message);
    setStatus('مدل آماده نشد. از «آماده‌سازی مدل» دوباره تلاش کن.', 'error');
    if (dialog.open) $('downloadMessage').scrollIntoView({ block: 'nearest' });
  }
  updateControls();
  renderModels();
}

function onWorkerMessage({ data }) {
  switch (data.type) {
    case 'status':
      showDownload(data.text, data.phase === 'download');
      break;
    case 'device':
      if (data.device === 'wasm' && ['large', 'turbo-fp16'].includes(state.loadingId)) {
        $('downloadMessage').textContent = 'این مدل روی پردازنده اجرا می‌شود و ممکن است کند باشد.';
      }
      break;
    case 'progress': {
      if (data.status === 'done') {
        showDownload('در حال آماده‌سازی مدل؛ ممکن است فایل‌های دیگری هم دانلود شوند…');
        break;
      }
      if (data.status !== 'progress' && !data.total) break;
      if ($('downloadProgress').hidden) $('downloadMessage').textContent = 'در حال دانلود فایل‌های مدل…';
      $('downloadProgress').hidden = false;
      $('downloadFile').textContent = data.file ? `فایل فعلی: ${data.file}` : '';
      const progress = data.total ? data.loaded / data.total * 100 : data.progress;
      if (Number.isFinite(progress)) {
        $('downloadBar').value = progress;
        $('downloadPercent').textContent = `${number.format(Math.round(progress))}٪`;
      } else {
        $('downloadBar').removeAttribute('value');
        $('downloadPercent').textContent = '';
      }
      break;
    }
    case 'ready':
      finishModelLoad(data.modelId);
      break;
    case 'error':
      console.error(data.message);
      finishModelLoad(null, 'بارگذاری مدل انجام نشد. اتصال یا فضای آزاد را بررسی کن، یا مدل سبک‌تری انتخاب کن.');
      break;
    case 'result':
    case 'job-error':
      receiveSegment(data);
      break;
  }
}

async function deleteModels(ids) {
  if (state.loadingId || state.removing || state.phase !== 'idle') return;
  const all = ids.length === MODELS.length;
  const label = all ? 'همهٔ مدل‌های دانلودشده' : `مدل ${getModel(ids[0]).name}`;
  if (!confirm(`${label} از حافظهٔ مرورگر پاک شود؟ برای استفادهٔ دوباره باید آن را دانلود کنی.`)) return;
  state.removing = true;
  const activeRemoved = ids.includes(state.modelId);
  if (activeRemoved) {
    state.worker?.terminate();
    state.worker = null;
    state.modelId = null;
  }
  updateControls();
  renderModels();
  try {
    await removeModels(ids);
    if (ids.includes(localStorage.getItem(modelKey))) localStorage.removeItem(modelKey);
    state.installed = (await reconcileInstalled()).installed;
    showDownload('مدل از حافظهٔ مرورگر پاک شد.');
  } catch (error) {
    console.error(error);
    showDownload('پاک کردن مدل کامل نشد. دوباره تلاش کن.');
  } finally {
    state.removing = false;
    updateControls();
    renderModels();
  }
  if (activeRemoved) {
    const replacement = chooseStartupModel(state.installed, localStorage.getItem(modelKey), state.modelOrder);
    if (replacement) loadModel(replacement);
    else setStatus('برای تبدیل صدا، یک مدل آماده کن.');
  }
}

function startConversion(parts, replaceText) {
  if (!parts.length) {
    setPhase('idle');
    setStatus('صدایی برای تبدیل پیدا نشد.', 'error');
    return;
  }
  state.conversion = { parts, total: parts.length, complete: 0, failures: 0, hasText: false, replaceText, currentId: null };
  state.phase = 'converting';
  sendSegment();
}

function sendSegment() {
  const job = state.conversion;
  if (job.complete >= job.parts.length) {
    finishConversion();
    return;
  }
  const audio = job.parts[job.complete];
  job.parts[job.complete] = null;
  job.currentId = ++state.jobId;
  setPhase('converting', `در حال تبدیل بخش ${number.format(job.complete + 1)} از ${number.format(job.total)}…`);
  state.worker.postMessage({ type: 'transcribe', id: job.currentId, audio: audio.buffer }, [audio.buffer]);
}

function receiveSegment(data) {
  const job = state.conversion;
  if (!job || data.id !== job.currentId) return;
  if (data.type === 'job-error') {
    job.failures++;
    console.warn(data.message);
  } else if (data.text?.trim()) {
    const current = $('transcript').value;
    if (!job.hasText && job.replaceText && current) state.previousText = current;
    const head = job.hasText || !job.replaceText ? current.trim() : '';
    setText([head, data.text.trim()].filter(Boolean).join(' '));
    job.hasText = true;
  }
  job.complete++;
  sendSegment();
}

function finishConversion() {
  const { hasText, failures } = state.conversion;
  state.conversion = null;
  setPhase('idle');
  if (failures) {
    const message = hasText ? 'بخشی از گفتار تبدیل شد. یک یا چند بخش با خطا مواجه شد.'
      : 'تبدیل انجام نشد. صدای واضح‌تر یا مدل دیگری را امتحان کن.';
    setStatus(message, 'error');
  } else if (!hasText) {
    setStatus('گفتاری در این صدا تشخیص داده نشد.', 'error');
  } else {
    setStatus('تبدیل انجام شد. متن را می‌توانی ویرایش یا کپی کنی.');
  }
}

async function releaseCapture(capture) {
  capture.stream?.getTracks().forEach(track => track.stop());
  if (capture.context) await capture.context.close().catch(console.warn);
}

async function beginRecording() {
  if (!state.modelId) {
    showModels($('recordButton'));
    return;
  }
  if (!navigator.mediaDevices?.getUserMedia) {
    setStatus('میکروفون در این مرورگر یا نشانی در دسترس نیست. فایل صوتی انتخاب کن.', 'error');
    return;
  }
  setPhase('permission', 'در انتظار اجازهٔ دسترسی به میکروفون…');
  const capture = { stream: null, context: null, frames: [], timer: null };
  try {
    capture.stream = await navigator.mediaDevices.getUserMedia({ audio: { echoCancellation: true, noiseSuppression: true, channelCount: 1 } });
    const Audio = window.AudioContext || window.webkitAudioContext;
    capture.context = new Audio();
    await capture.context.resume();
    await capture.context.audioWorklet.addModule('/audio.worklet.js');
    const source = capture.context.createMediaStreamSource(capture.stream);
    const processor = new AudioWorkletNode(capture.context, 'pcm-stream-processor');
    const mute = capture.context.createGain();
    mute.gain.value = 0;
    source.connect(processor).connect(mute).connect(capture.context.destination);
    processor.port.onmessage = ({ data }) => capture.frames.push(data);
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
    startConversion(recordingToChunks(capture.frames, rate), true);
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
  if (!state.modelId) {
    showModels($('transcribeFile'));
    return;
  }
  setPhase('preparing', 'در حال خواندن فایل صوتی…');
  let context;
  try {
    const Audio = window.AudioContext || window.webkitAudioContext;
    context = new Audio();
    const decoded = await context.decodeAudioData(await state.selectedFile.arrayBuffer());
    const mono = resampleLinear(audioToMono(decoded), decoded.sampleRate);
    await context.close().catch(console.warn);
    context = null;
    startConversion(splitIntoChunks(mono), false);
  } catch (error) {
    console.error(error);
    setPhase('idle');
    setStatus('مرورگر نتوانست این فایل را بخواند. سلامت فایل را بررسی کن یا نسخهٔ WAV را امتحان کن.', 'error');
  } finally {
    if (context) await context.close().catch(console.warn);
  }
}

async function copyText() {
  const field = $('transcript');
  if (!field.value.trim()) return;
  try {
    await navigator.clipboard.writeText(field.value.trim());
    notify('متن کپی شد.');
  } catch {
    field.focus();
    field.select();
    notify(document.execCommand('copy') ? 'متن کپی شد.' : 'متن انتخاب شد. از فرمان کپی مرورگر استفاده کن.');
  }
}

async function restoreStartupModel() {
  try {
    const { installed, previouslyMarked } = await reconcileInstalled();
    state.installed = installed;
    const device = await detectDevice();
    state.modelOrder = modelPreference(device);
    const candidate = chooseStartupModel(installed, localStorage.getItem(modelKey), state.modelOrder);
    if (candidate) loadModel(candidate);
    else if (Object.keys(previouslyMarked).length) setStatus('مدل ذخیره‌شده پیدا نشد. برای تبدیل، مدل را دوباره دانلود کن.');
  } catch (error) {
    console.warn(error);
    setStatus('برای تبدیل صدا، یک مدل آماده کن.');
  } finally {
    state.starting = false;
    renderModels();
    updateControls();
  }
}

async function detectDevice() {
  const mobile = navigator.userAgentData?.mobile || matchMedia('(pointer: coarse) and (max-width: 64rem)').matches;
  let webgpu = false;
  if (!mobile && navigator.gpu) {
    try {
      webgpu = Boolean(await Promise.race([
        navigator.gpu.requestAdapter(),
        new Promise(resolve => setTimeout(() => resolve(null), 700))
      ]));
    } catch (error) {
      console.warn(error);
    }
  }
  return { mobile, webgpu, memory: navigator.deviceMemory };
}

function bootstrap() {
  for (const button of [$('changeModel'), $('setupModel')]) button.addEventListener('click', () => showModels(button));
  dialog.addEventListener('keydown', trapDialogFocus);
  dialog.addEventListener('close', () => {
    if (state.modelId && !state.loadingId) $('downloadBox').hidden = true;
    const opener = state.modelOpener;
    const focused = document.activeElement;
    if (focused !== document.body && focused !== opener && !dialog.contains(focused)) return;
    (opener && !opener.hidden && !opener.disabled ? opener : $('changeModel')).focus();
  });
  dialog.addEventListener('click', event => {
    const button = event.target.closest('button');
    if (button?.dataset.model) loadModel(button.dataset.model);
    if (button?.dataset.delete) deleteModels([button.dataset.delete]);
  });
  $('removeAllModels').addEventListener('click', () => deleteModels(MODELS.map(model => model.id)));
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
  $('copyButton').addEventListener('click', copyText);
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
  restoreStartupModel();
}

bootstrap();
