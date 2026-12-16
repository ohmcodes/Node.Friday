// Cloudflare Turnstile on the public forms that create accounts or send mail. Off until both keys are set.
import { config } from '../libs/config.js';

export const captchaSiteKey = () => (config.turnstileSiteKey && config.turnstileSecret ? config.turnstileSiteKey : null);

/** Returns null when the request may proceed, else { status, error }. Fails closed. */
export async function checkCaptcha(token, ip) {
  if (!captchaSiteKey()) return null;
  if (typeof token !== 'string' || !token || token.length > 4000) return { status: 400, error: 'Please complete the "are you human" check' };
  try {
    const res = await fetch(config.turnstileVerifyUrl, { method: 'POST', body: new URLSearchParams({ secret: config.turnstileSecret, response: token, remoteip: ip || '' }), signal: AbortSignal.timeout(10000) });
    if ((await res.json()).success === true) return null;
    return { status: 400, error: 'The "are you human" check failed. Please try again.' };
  } catch (e) {
    console.error('[captcha]', e.message);
    return { status: 503, error: 'Could not run the "are you human" check. Try again shortly.' };
  }
}
