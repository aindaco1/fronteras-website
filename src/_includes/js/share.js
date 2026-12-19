const host = document.querySelector(".festival-share");
const { title, url, icons } = host.dataset;
globalThis.DustWaveShareBar?.mount(host, { title, url }, { image: {
  brand: 'Fronteras', title: title.replace(/ — Fronteras Micro-film Festival$/, ''), background: '#6fcae7', ink: '#000', accent: '#c5004a',
  mark: document.querySelector('img.pfp')?.src
}, icons });
