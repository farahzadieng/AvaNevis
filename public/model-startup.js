const lightweightFirst = ['persian-base', 'turbo-q8', 'turbo-fp16', 'large'];

export function modelPreference({ mobile = true, webgpu = false, memory } = {}) {
  if (mobile || !webgpu) return lightweightFirst;
  if (memory && memory < 4) return lightweightFirst;
  if (memory >= 8) return ['large', 'turbo-fp16', 'persian-base', 'turbo-q8'];
  return ['turbo-fp16', 'persian-base', 'turbo-q8', 'large'];
}

export function chooseStartupModel(installed, remembered, models = lightweightFirst) {
  if (!installed || typeof installed !== 'object') return null;
  if (remembered && installed[remembered] && models.includes(remembered)) return remembered;
  return models.find(id => installed[id]) || null;
}
