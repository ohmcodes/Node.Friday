// Zoom for the public board page (no app code is loaded there).
const img = document.getElementById('board'), box = img.parentElement;
let k = 1;
const apply = () => { img.style.width = `${Math.round(img.naturalWidth * k)}px`; };
const fit = () => { k = Math.min(1, box.clientWidth / img.naturalWidth, box.clientHeight / img.naturalHeight) || 1; apply(); };
const zoom = (by) => { k = Math.min(4, Math.max(0.1, k * by)); apply(); };
document.getElementById('in').onclick = () => zoom(1.25);
document.getElementById('out').onclick = () => zoom(0.8);
document.getElementById('fit').onclick = fit;
if (img.complete) fit(); else img.onload = fit;
