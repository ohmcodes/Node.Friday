import { h, mount, field } from '../js/ui.js';
import { api } from '../js/api.js';
import { state } from '../js/state.js';
import { helpLinks } from '../js/links.js';

const done = () => { location.hash = '#/'; location.reload(); };
const shell = (title, ...kids) => h('div', { class: 'auth' }, h('div', { class: 'card col', style: { gap: '12px' } }, h('h1', null, h('img', { src: '/img/logo.svg', alt: '', width: 30, height: 30, style: { verticalAlign: 'middle', marginRight: '8px' } }), 'Friyay!'), h('div', { class: 'muted' }, title), ...kids, /Electron|; wv\)/.test(navigator.userAgent) ? null : h('a', { class: 'small muted', href: '/' }, '← About Friyay'), helpLinks()));

/** Cloudflare Turnstile widget, only when the server has keys for it. */
function captcha(sitekey) {
  if (!sitekey) return { el: null, token: () => undefined, reset: () => {} };
  const el = h('div'); let id = null, value = '';
  const draw = () => { id = window.turnstile.render(el, { sitekey, callback: (t) => { value = t; }, 'expired-callback': () => { value = ''; } }); };
  if (window.turnstile) queueMicrotask(draw);
  else document.head.append(h('script', { src: 'https://challenges.cloudflare.com/turnstile/v0/api.js?render=explicit', async: true, onload: draw }));
  return { el, token: () => value || undefined, reset: () => { value = ''; if (id !== null) window.turnstile.reset(id); } };
}

export async function render(root, { kind, token }) {
  const err = h('div', { class: 'err' });
  const fail = (e) => { err.textContent = e.message; };
  if (state.user && ['login', 'register'].includes(kind)) { location.hash = '#/'; return; }

  if (kind === 'invite' && state.user) {
    const drop = () => sessionStorage.removeItem('friday:invite');
    mount(root, shell('Workspace invitation', h('p', null, `You are signed in as ${state.user.email}.`), err,
      h('button', { class: 'btn primary', onclick: async () => { try { const r = await api.post('/api/invites/accept', { token }); drop(); localStorage.setItem('friday.ws', r.workspace.id); done(); } catch (e) { fail(e); } } }, 'Accept invitation'),
      h('button', { class: 'btn', onclick: () => { drop(); location.hash = '#/'; } }, 'Not now')));
    return;
  }
  /** A button that mails a fresh verification link. */
  const resend = (email) => h('button', { class: 'btn', onclick: async (e) => { e.target.disabled = true; try { await api.post('/api/auth/resend-verification', { email }); err.className = 'ok'; err.textContent = 'If that account still needs it, a new link is on its way (one per minute).'; } catch (er) { fail(er); } setTimeout(() => { e.target.disabled = false; }, 60000); } }, 'Resend verification email');
  const checkInbox = (address, delivered) => mount(root, shell('Check your email',
    h('p', null, delivered ? `We sent a verification link to ${address}. Open it, then sign in.` : `Your account is created, but the verification email to ${address} could not be delivered. Try resending, or contact the site owner.`),
    err, resend(address), h('a', { href: '#/login' }, 'Back to sign in')));

  if (kind === 'login') {
    const email = h('input', { type: 'email', autocomplete: 'username', placeholder: 'you@studio.com' }), pw = h('input', { type: 'password', autocomplete: 'current-password' });
    const submit = async () => {
      try {
        const r = await api.post('/api/auth/login', { email: email.value, password: pw.value });
        if (r.twoFactorRequired) return twoFactor(r);
        done();
      } catch (e) {
        fail(e);
        if (e.data?.code === 'email_unverified' && !err.nextSibling?.dataset?.resend) { const b = resend(email.value); b.dataset.resend = '1'; err.after(b); }
      }
    };
    const twoFactor = (r) => {
      const code = h('input', { placeholder: '6-digit code', inputmode: 'numeric', autocomplete: 'one-time-code' }), rec = h('input', { placeholder: 'or a recovery code' });
      mount(root, shell('Two-factor authentication', field('Authenticator code', code), r.methods.includes('sms') ? h('button', { class: 'btn', onclick: async () => { await api.post('/api/auth/login/sms-code', { challenge: r.challenge }); err.textContent = 'Text message sent.'; } }, '📱 Text me a code') : null, field('Recovery code', rec), err,
        h('button', { class: 'btn primary', onclick: async () => { try { await api.post('/api/auth/login/2fa', { challenge: r.challenge, code: code.value || undefined, recoveryCode: rec.value || undefined }); done(); } catch (e) { fail(e); } } }, 'Verify')));
      code.focus();
    };
    pw.addEventListener('keydown', (e) => e.key === 'Enter' && submit());
    mount(root, shell('Sign in to your studio', field('Email', email), field('Password', pw), err, h('button', { class: 'btn primary', onclick: submit }, 'Sign in'),
      h('div', { class: 'row small' }, h('a', { href: '#/forgot' }, 'Forgot password?'), h('div', { class: 'spacer' }), h('a', { href: '#/register' }, 'Create account'))));
    email.focus();
  } else if (kind === 'register' || kind === 'invite') {
    const cfg = await api.get('/api/auth/config').catch(() => ({ registration: 'open' }));
    const toLogin = () => { if (kind === 'invite') sessionStorage.setItem('friday:invite', token); };
    const loginLink = h('div', { class: 'small' }, h('a', { href: '#/login', onclick: toLogin }, 'Already have an account?'));
    if (cfg.registration === 'closed' || (cfg.registration === 'invite' && kind === 'register')) {
      return mount(root, shell(cfg.registration === 'closed' ? 'Registration is closed' : 'Registration is by invitation only', loginLink));
    }
    const email = h('input', { type: 'email', autocomplete: 'email' }), name = h('input', { maxlength: 80 }), pw = h('input', { type: 'password', autocomplete: 'new-password', placeholder: 'min 8 characters', maxlength: 128 }), wsn = h('input', { placeholder: 'My Studio', maxlength: 80 });
    // Hidden from people; bots that fill every field give themselves away.
    const trap = h('input', { name: 'website', tabindex: -1, autocomplete: 'off', 'aria-hidden': 'true', style: { position: 'absolute', left: '-9999px' } });
    const submit = async (e) => {
      const button = e.target; button.disabled = true; err.textContent = '';
      try {
        const r = await api.post('/api/auth/register', { captcha: human.token(), email: email.value, name: name.value, password: pw.value, workspaceName: wsn.value || undefined, inviteToken: kind === 'invite' ? token : undefined, website: trap.value || undefined });
        if (r.verificationRequired) return checkInbox(email.value, r.emailDelivered);
        done();
      } catch (er) { fail(er); button.disabled = false; human.reset(); }
    };
    const human = captcha(cfg.captchaSiteKey);
    mount(root, shell(kind === 'invite' ? 'You were invited — create your account' : 'Create your account', field('Name', name), field('Email', email), field('Password', pw), kind === 'register' ? field('Studio / workspace name', wsn) : null, trap, human.el, err,
      h('div', { class: 'small muted' }, 'By creating an account you agree to the ', h('a', { href: '/terms' }, 'Terms of Service'), ' and ', h('a', { href: '/privacy' }, 'Privacy Policy'), '.'),
      h('button', { class: 'btn primary', onclick: submit }, 'Create account'), loginLink));
  } else if (kind === 'verify') {
    mount(root, shell('Verifying your email…'));
    try { await api.post('/api/auth/verify', { token }); mount(root, shell('Email verified ✅', h('a', { class: 'btn primary', href: '#/' }, 'Continue'))); } catch (e) { mount(root, shell('Verification failed', h('div', { class: 'err' }, e.message), h('a', { href: '#/login' }, 'Back'))); }
  } else if (kind === 'forgot') {
    const email = h('input', { type: 'email' });
    const cfg = await api.get('/api/auth/config').catch(() => ({}));
    const human = captcha(cfg.captchaSiteKey);
    mount(root, shell('Reset your password', field('Email', email), human.el, err, h('button', { class: 'btn primary', onclick: async () => { try { await api.post('/api/auth/forgot', { email: email.value, captcha: human.token() }); err.className = 'ok'; err.textContent = 'If that account exists, an email is on its way.'; } catch (e) { err.className = 'err'; fail(e); } human.reset(); } }, 'Send reset link')));
  } else if (kind === 'reset') {
    const pw = h('input', { type: 'password', placeholder: 'new password' });
    mount(root, shell('Choose a new password', field('Password', pw), err, h('button', { class: 'btn primary', onclick: async () => { try { await api.post('/api/auth/reset', { token, password: pw.value }); location.hash = '#/login'; } catch (e) { fail(e); } } }, 'Save')));
  }
}
