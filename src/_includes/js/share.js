const host = document.querySelector(".festival-share");
const { title, url, icons } = host.dataset;
globalThis.DustWaveShareBar?.mount(host, { title, url }, { icons });
