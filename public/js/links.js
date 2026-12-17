// Help and legal links shown in the app. Pages open in the same tab: the desktop app blocks same-site popups.
import { h } from './ui.js';

const LINKS = [
  ['Contact us', '/#contact'],
  ['Discord', 'https://discord.gg/EPaVUcANm2'],
  ['Feedback', 'https://github.com/ohmcodes/Node.Friyay/issues/new?template=feedback.yml'],
  ['Terms', '/terms'],
  ['Privacy', '/privacy'],
];

export const helpLinks = () => h('div', { class: 'help-links small' }, LINKS.map(([label, href]) =>
  h('a', href.startsWith('http') ? { href, target: '_blank', rel: 'noopener' } : { href }, label)));
