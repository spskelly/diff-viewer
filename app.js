// register service worker
if ('serviceWorker' in navigator) {
  navigator.serviceWorker.register('./service-worker.js', { scope: './' })
    .then(reg => console.log('service worker registered', reg))
    .catch(err => console.log('service worker registration failed', err));
}

// state
const state = {
  left: { text: '', filename: '' },
  right: { text: '', filename: '' },
  viewMode: 'side-by-side',
  ignoreWhitespace: false,
  language: 'auto',
  isDarkMode: localStorage.getItem('theme') !== 'light',
};

// dom
const dom = {
  leftText: document.getElementById('leftText'),
  rightText: document.getElementById('rightText'),
  leftLabel: document.getElementById('leftLabel'),
  rightLabel: document.getElementById('rightLabel'),
  fileInputLeft: document.getElementById('fileInputLeft'),
  fileInputRight: document.getElementById('fileInputRight'),
  stats: document.getElementById('stats'),
  hint: document.getElementById('hint'),
  manualDiffBtn: document.getElementById('manualDiffBtn'),
  diffOutput: document.getElementById('diffOutput'),
  viewMode: document.getElementById('viewMode'),
  languageSelect: document.getElementById('languageSelect'),
  ignoreWhitespace: document.getElementById('ignoreWhitespace'),
  toggleTheme: document.getElementById('toggleTheme'),
  helpBtn: document.getElementById('helpBtn'),
  closeModal: document.getElementById('closeModal'),
  shortcutsModal: document.getElementById('shortcutsModal'),
  toast: document.getElementById('toast'),
};

// utilities
function showToast(message, { error = false, duration = 3000 } = {}) {
  dom.toast.textContent = message;
  dom.toast.classList.toggle('error', error);
  dom.toast.style.display = 'block';
  clearTimeout(showToast._timer);
  showToast._timer = setTimeout(() => {
    dom.toast.style.display = 'none';
  }, duration);
}

function setSideText(side, text, filename = '') {
  state[side].text = text;
  state[side].filename = filename;
  dom[`${side}Text`].value = text;
  dom[`${side}Label`].textContent = filename || (side === 'left' ? 'Original' : 'Changed');
  scheduleDiff();
}

// textarea -> state
dom.leftText.addEventListener('input', () => {
  state.left.text = dom.leftText.value;
  state.left.filename = '';
  dom.leftLabel.textContent = 'Original';
  scheduleDiff();
});

dom.rightText.addEventListener('input', () => {
  state.right.text = dom.rightText.value;
  state.right.filename = '';
  dom.rightLabel.textContent = 'Changed';
  scheduleDiff();
});

// per-side buttons (Clear / Upload via event delegation)
document.querySelector('.inputs').addEventListener('click', (event) => {
  const button = event.target.closest('button[data-action]');
  if (!button) return;
  const side = button.dataset.side;
  const action = button.dataset.action;

  if (action === 'clear') {
    setSideText(side, '');
    return;
  }
  if (action === 'upload') {
    dom[`fileInput${side === 'left' ? 'Left' : 'Right'}`].click();
    return;
  }
});

// file input -> read as text -> fill that side
async function handleFileInput(side, file) {
  if (!file) return;
  try {
    const text = await file.text();
    setSideText(side, text, file.name);
  } catch (err) {
    showToast(`Failed to read ${file.name}: ${err.message}`, { error: true });
  }
}

dom.fileInputLeft.addEventListener('change', async (event) => {
  const file = event.target.files[0];
  await handleFileInput('left', file);
  event.target.value = '';
});

dom.fileInputRight.addEventListener('change', async (event) => {
  const file = event.target.files[0];
  await handleFileInput('right', file);
  event.target.value = '';
});

// drag-and-drop per pane
function wireDropZone(side) {
  const pane = document.querySelector(`.pane[data-side="${side}"]`);

  pane.addEventListener('dragover', (event) => {
    if (!Array.from(event.dataTransfer.types || []).includes('Files')) return;
    event.preventDefault();
    pane.classList.add('drag-over');
  });

  pane.addEventListener('dragleave', (event) => {
    if (event.target === pane) {
      pane.classList.remove('drag-over');
    }
  });

  pane.addEventListener('drop', async (event) => {
    event.preventDefault();
    pane.classList.remove('drag-over');
    const file = event.dataTransfer.files[0];
    await handleFileInput(side, file);
  });
}

wireDropZone('left');
wireDropZone('right');

// prevent the page from navigating when a file is dropped outside the panes
window.addEventListener('dragover', (event) => {
  if (Array.from(event.dataTransfer.types || []).includes('Files')) {
    event.preventDefault();
  }
});

window.addEventListener('drop', (event) => {
  if (Array.from(event.dataTransfer.types || []).includes('Files')) {
    event.preventDefault();
  }
});

// stub — replaced in Task 5 with real diff pipeline
function scheduleDiff() {
  // placeholder
}

console.log('diff viewer initialized');
