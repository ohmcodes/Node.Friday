import { h, mount, field } from '../js/ui.js';
import { api } from '../js/api.js';
import { state } from '../js/state.js';

const done = () => { location.hash = '#/'; location.reload(); };
const shell = (title, ...kids) => h('div', { class: 'auth' }, h('div', { class: 'card col', style: { gap: '12px' } }, h('h1', null, '◆ Friday'), h('div', { class: 'muted' }, title), ...kids));

export async function render(root, { kind, token }) {
  const err = h('div', { class: 'err' });
  const fail = (e) => { err.textContent = e.message; };
  if (state.user && ['login', 'register'].includes(kind)) { location.hash = '#/'; return; }

  if (kind === 'login') {
    const email = h('input', { type: 'email', autocomplete: 'username', placeholder: 'you@studio.com' }), pw = h('input', { type: 'password', autocomplete: 'current-password' });
    const submit = async () => {
      try {
        const r = await api.post('/api/auth/login', { email: email.value, password: pw.value });
        if (r.twoFactorRequired) return twoFactor(r);
        done();
      } catch (e) { fail(e); }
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
    const email = h('input', { type: 'email' }), name = h('input'), pw = h('input', { type: 'password', autocomplete: 'new-password', placeholder: 'min 8 characters' }), wsn = h('input', { placeholder: 'My Studio' });
    mount(root, shell(kind === 'invite' ? 'You were invited — create your account' : 'Create your account', field('Name', name), field('Email', email), field('Password', pw), kind === 'register' ? field('Studio / workspace name', wsn) : null, err,
      h('button', { class: 'btn primary', onclick: async () => { try { await api.post('/api/auth/register', { email: email.value, name: name.value, password: pw.value, workspaceName: wsn.value || undefined, inviteToken: kind === 'invite' ? token : undefined }); done(); } catch (e) { fail(e); } } }, 'Create account'),
      h('div', { class: 'small' }, h('a', { href: '#/login' }, 'Already have an account?'))));
  } else if (kind === 'verify') {
    mount(root, shell('Verifying your email…'));
    try { await api.post('/api/auth/verify', { token }); mount(root, shell('Email verified ✅', h('a', { class: 'btn primary', href: '#/' }, 'Continue'))); } catch (e) { mount(root, shell('Verification failed', h('div', { class: 'err' }, e.message), h('a', { href: '#/login' }, 'Back'))); }
  } else if (kind === 'forgot') {
    const email = h('input', { type: 'email' });
    mount(root, shell('Reset your password', field('Email', email), err, h('button', { class: 'btn primary', onclick: async () => { await api.post('/api/auth/forgot', { email: email.value }); err.className = 'ok'; err.textContent = 'If that account exists, an email is on its way.'; } }, 'Send reset link')));
  } else if (kind === 'reset') {
    const pw = h('input', { type: 'password', placeholder: 'new password' });
    mount(root, shell('Choose a new password', field('Password', pw), err, h('button', { class: 'btn primary', onclick: async () => { try { await api.post('/api/auth/reset', { token, password: pw.value }); location.hash = '#/login'; } catch (e) { fail(e); } } }, 'Save')));
  }
}
