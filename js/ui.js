// Modal dialogs and toasts.
export function modal(html, { onOpen, dismissable = true, wide = false } = {}) {
  const root = document.getElementById('modal');
  const card = root.querySelector('.modal-card');
  card.className = 'modal-card' + (wide ? ' wide' : '');
  card.innerHTML = (dismissable ? '<button class="modal-close" aria-label="Close">×</button>' : '') + html;
  root.classList.remove('hidden');
  const close = () => { root.classList.add('hidden'); card.innerHTML = ''; root.onclick = null; };
  root.onclick = (e) => {
    if (dismissable && (e.target === root || e.target.closest('.modal-close'))) close();
  };
  if (onOpen) onOpen(card, close);
  return close;
}

export function closeModal() {
  const root = document.getElementById('modal');
  root.classList.add('hidden');
  root.querySelector('.modal-card').innerHTML = '';
}

export function confirmDialog(text, okLabel = 'OK') {
  return new Promise((resolve) => {
    modal(`<h2>${text}</h2><div class="row gap end"><button class="btn ghost" data-r="0">Cancel</button><button class="btn primary" data-r="1">${okLabel}</button></div>`, {
      onOpen: (card, close) => card.addEventListener('click', (e) => {
        const r = e.target.closest('[data-r]')?.dataset.r;
        if (r !== undefined) { close(); resolve(r === '1'); }
      }),
    });
  });
}

let toastTimer;
export function toast(text, ms = 2500) {
  const el = document.getElementById('toast');
  el.textContent = text;
  el.classList.add('show');
  clearTimeout(toastTimer);
  toastTimer = setTimeout(() => el.classList.remove('show'), ms);
}

export function download(filename, text) {
  const a = document.createElement('a');
  a.href = URL.createObjectURL(new Blob([text], { type: 'text/plain' }));
  a.download = filename;
  document.body.appendChild(a);
  a.click();
  setTimeout(() => { URL.revokeObjectURL(a.href); a.remove(); }, 100);
}

export async function copyText(text) {
  try { await navigator.clipboard.writeText(text); toast('Copied to clipboard'); }
  catch { toast('Copy failed — select and copy manually'); }
}
