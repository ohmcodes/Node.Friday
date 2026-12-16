// Behaviour for the landing page. The page reads fine without any of it.
import { md } from './ui.js';
import { api } from './api.js';
import { applyTheme } from './theme.js';

const $ = (s) => document.querySelector(s);
const root = document.documentElement;
$('#year').textContent = new Date().getFullYear();

// Light/dark, shared with the app. Named themes stay an app setting, so the landing page keeps the default look.
$('#mode').addEventListener('click', () => {
  applyTheme({ mode: root.dataset.mode === 'dark' ? 'light' : 'dark' });
  root.dataset.theme = 'default';
});
matchMedia('(prefers-color-scheme: light)').addEventListener('change', () => { root.dataset.theme = 'default'; });

// Mobile menu
const menu = $('#menu'), burger = $('#burger');
const setMenu = (open) => { menu.classList.toggle('open', open); burger.setAttribute('aria-expanded', String(open)); };
burger.addEventListener('click', () => setMenu(!menu.classList.contains('open')));
menu.addEventListener('click', (e) => e.target.closest('a') && setMenu(false));
document.addEventListener('keydown', (e) => e.key === 'Escape' && setMenu(false));

// Links to #privacy / #terms open that section.
const openTarget = () => { const el = location.hash && document.getElementById(location.hash.slice(1)); if (el?.tagName === 'DETAILS') el.open = true; };
addEventListener('hashchange', openTarget);
openTarget();

// Contact form
const form = $('#contact-form'), status = $('#contact-status');
let captchaToken, captchaId = null;
const say = (text, bad) => { status.textContent = text; status.classList.toggle('err', !!bad); };
form.addEventListener('submit', async (e) => {
  e.preventDefault();
  const button = form.querySelector('button');
  button.disabled = true;
  say('Sending…');
  try {
    await api.post('/api/contact', { ...Object.fromEntries(new FormData(form)), captcha: captchaToken });
    form.reset();
    say('Thanks, your message was sent.');
  } catch (err) {
    say(err.message === 'Not found' ? 'The contact form is not available yet. Please try again later.' : err.message, true);
  }
  button.disabled = false;
  captchaToken = undefined;
  if (captchaId !== null) window.turnstile.reset(captchaId);
});

// Sign-up mode and CAPTCHA come from the server.
api.get('/api/auth/config').then((cfg) => {
  if (cfg.registration && cfg.registration !== 'open') {
    const note = $('#signup-note');
    note.textContent = cfg.registration === 'closed' ? 'New sign-ups are currently closed.' : 'New accounts are by invitation only. Contact us to ask for one.';
    note.hidden = false;
  }
  if (cfg.captchaSiteKey) {
    const s = document.createElement('script');
    s.src = 'https://challenges.cloudflare.com/turnstile/v0/api.js?render=explicit';
    s.onload = () => { captchaId = window.turnstile.render('#captcha', { sitekey: cfg.captchaSiteKey, callback: (t) => { captchaToken = t; }, 'expired-callback': () => { captchaToken = undefined; } }); };
    document.head.append(s);
  }
}).catch(() => {});

// Changelog, from CHANGELOG.md. md() escapes its input first.
fetch('/api/changelog').then((r) => (r.ok ? r.json() : Promise.reject(new Error(r.status)))).then((d) => {
  $('#log').replaceChildren(md(d.markdown));
}).catch(() => {
  $('#log').innerHTML = '<p class="note">The changelog could not be loaded. <a href="https://github.com/ohmcodes/Node.Friday/blob/main/CHANGELOG.md" rel="noopener" target="_blank">Read it on GitHub ↗</a></p>';
});
