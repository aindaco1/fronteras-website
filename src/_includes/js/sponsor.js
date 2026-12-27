import './turnstile-browser.js';
import { validateAnswers } from './contract.js';
import { add, render } from './sponsor-fields.js';

const endpoint = '/api/forms/sponsor';
const root = document.querySelector('#sponsor-inquiry');
const status = root.querySelector('[role=status]');
const placement = root.querySelector('[data-placement]');
const fallback = root.querySelector('[data-fallback]');
const local = location.hostname === '127.0.0.1';
function show(message) {
  status.textContent = message;
  status.focus();
}

async function mount() {
  const response = await fetch(endpoint, { credentials: 'omit', signal: AbortSignal.timeout(10000) });
  if (!response.ok) throw new Error('unavailable');
  const view = await response.json();
  const { form, challenge, submit } = render(placement, view);
  let token = '', busy = false, widget, size, key, previous, complete = false;
  const simulated = local && view.simulate;
  const retry = add(form, 'button', 'Retry verification');
  retry.type = 'button';
  retry.hidden = true;
  function ready(value) {
    if (complete) return;
    token = value;
    submit.disabled = busy || !value;
    retry.hidden = Boolean(value);
    fallback.hidden = Boolean(value);
  }
  function verify() {
    if (busy || complete || !challenge.clientWidth) return;
    if (simulated) {
      challenge.textContent = 'Local preview · Verification simulated';
      ready('local');
      return;
    }
    const options = window.DustWaveAdminShellTurnstile.options(challenge);
    if (widget !== undefined && options.size === size) return;
    if (widget !== undefined) window.turnstile.remove(widget);
    size = options.size;
    submit.disabled = true;
    token = '';
    widget = window.turnstile.render(challenge, {
      sitekey: view.siteKey, action: view.action, ...options, callback: ready,
      'expired-callback': () => ready(''), 'error-callback': () => ready('')
    });
  }
  const observer = new ResizeObserver(verify);
  retry.onclick = () => window.turnstile.reset(widget);
  form.onsubmit = async event => {
    event.preventDefault();
    if (!token || busy || complete) return;
    const controls = view.fields.map(field => form.elements.namedItem(field.id));
    const answers = Object.fromEntries(controls.map(e => [e.name, e.value]));
    const { invalid } = validateAnswers(view.fields, answers);
    if (invalid.length) {
      show('Check the highlighted answer.');
      const bad = form.elements.namedItem(invalid[0]);
      bad.setAttribute('aria-invalid', 'true');
      bad.oninput = () => bad.removeAttribute('aria-invalid');
      bad.focus();
      return;
    }
    const snapshot = JSON.stringify(answers);
    if (snapshot !== previous) key = crypto.randomUUID();
    previous = snapshot;
    busy = true;
    submit.disabled = true;
    controls.forEach(e => { e.disabled = true; });
    status.textContent = 'Sending…';
    try {
      const result = await fetch(endpoint, {
        method: 'POST', credentials: 'omit', headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ version: view.version, token, answers, submissionKey: key }),
        signal: AbortSignal.timeout(25000)
      });
      if (result.ok && (await result.json()).ok) {
        complete = true;
        observer.disconnect();
        if (!simulated) window.turnstile.remove(widget);
        placement.replaceChildren();
        show(view.sent);
      } else if (result.status === 409 || result.status === 410) {
        show('This form changed or closed. Copy your answers before reloading.');
        fallback.hidden = false;
        complete = true;
        observer.disconnect();
      } else if (result.status === 429) show('Please wait a minute before trying again.');
      else throw new Error('unknown');
    } catch {
      show('We couldn’t confirm receipt. Retry with the same answers to avoid a duplicate.');
    } finally {
      busy = false;
      controls.forEach(e => { e.disabled = false; });
      if (!complete) {
        token = '';
        if (simulated) verify();
        else { window.turnstile.reset(widget); verify(); }
      }
    }
  };
  if (!simulated && !window.turnstile) {
    await new Promise((resolve, reject) => {
      const script = document.createElement('script');
      script.src = 'https://challenges.cloudflare.com/turnstile/v0/api.js?render=explicit';
      script.onload = resolve;
      script.onerror = reject;
      document.head.append(script);
    });
  }
  verify();
  observer.observe(challenge);
}

mount().catch(() => {
  status.textContent = 'Online inquiries are temporarily unavailable.';
  fallback.hidden = false;
});
