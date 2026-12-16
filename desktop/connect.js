const url = document.getElementById('url'), err = document.getElementById('err');
const save = async (value) => { const problem = await window.fridayDesktop.setServer(value); err.textContent = problem || ''; };
window.fridayDesktop.getServer().then((v) => { url.value = v; });
document.getElementById('connect').onclick = () => save(url.value || 'https://friyay.ohmcodes.com');
document.getElementById('local').onclick = () => save('');
