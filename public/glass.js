// A local displacement map bends the thin bevel. CSS supplies the frost and fallback.
const transparency = matchMedia('(prefers-reduced-transparency: reduce)');
const contrast = matchMedia('(prefers-contrast: more)');
const ns = 'http://www.w3.org/2000/svg';

function mountLens() {
  if (transparency.matches || contrast.matches || document.querySelector('#glass-optics')) return;
  const side = 96;
  const canvas = document.createElement('canvas');
  canvas.width = canvas.height = side;
  const context = canvas.getContext('2d');
  if (!context) return;
  const field = context.createImageData(side, side);
  for (let y = 0; y < side; y++) {
    for (let x = 0; x < side; x++) {
      const dx = x - (side - 1) / 2;
      const dy = y - (side - 1) / 2;
      const bevel = Math.max(Math.abs(dx), Math.abs(dy)) / (side / 2);
      const edge = Math.sin(Math.PI * Math.max(0, (bevel - .72) / .28));
      const offset = (y * side + x) * 4;
      field.data[offset] = 128 - dx * edge * 2.2;
      field.data[offset + 1] = 128 - dy * edge * 2.2;
      field.data[offset + 3] = 255;
    }
  }
  context.putImageData(field, 0, 0);
  const element = (name, attributes) => {
    const node = document.createElementNS(ns, name);
    for (const [key, value] of Object.entries(attributes)) node.setAttribute(key, value);
    return node;
  };
  const svg = element('svg', { id: 'glass-optics', class: 'icon-library', 'aria-hidden': 'true' });
  const filter = element('filter', {
    id: 'glass-lens', x: 0, y: 0, width: 1, height: 1, primitiveUnits: 'objectBoundingBox',
    'color-interpolation-filters': 'sRGB'
  });
  filter.append(
    element('feImage', { href: canvas.toDataURL(), x: 0, y: 0, width: 1, height: 1, preserveAspectRatio: 'none', result: 'bevel' }),
    element('feDisplacementMap', { in: 'SourceGraphic', in2: 'bevel', scale: '.15', xChannelSelector: 'R', yChannelSelector: 'G' })
  );
  svg.append(filter);
  document.body.prepend(svg);
  document.documentElement.classList.add('glass-optics');
}

mountLens();
for (const option of [transparency, contrast]) {
  option.addEventListener('change', () => {
    document.documentElement.classList.remove('glass-optics');
    document.querySelector('#glass-optics')?.remove();
    mountLens();
  });
}
