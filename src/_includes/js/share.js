const host = document.querySelector(".festival-share");
const { title, url, icons } = host.dataset;
globalThis.DustWaveShareBar?.mount(host, { title, url }, { image: { brand: 'Fronteras Micro-film Festival', background: '#1d1716', ink: '#fff2dc' }, icons });
