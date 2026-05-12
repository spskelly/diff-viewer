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
    if (!pane.contains(event.relatedTarget)) {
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

// diff pipeline
const DEBOUNCE_MS = 250;
const SOFT_SIZE_LIMIT = 1 * 1024 * 1024;  // 1MB - skip live diff above this
const HARD_SIZE_LIMIT = 5 * 1024 * 1024;  // 5MB - reject above this
let debounceTimer = null;

function normalizeIfWhitespaceIgnored(text) {
  if (!state.ignoreWhitespace) return text;
  return text
    .split('\n')
    .map(line => line.replace(/[ \t]+/g, ' ').replace(/[ \t]+$/, ''))
    .join('\n');
}

function looksBinary(text) {
  const sample = text.slice(0, 1024);
  return sample.includes('\0');
}

function countAdditionsDeletions(patch) {
  let additions = 0;
  let deletions = 0;
  for (const line of patch.split('\n')) {
    if (line.startsWith('+') && !line.startsWith('+++')) additions += 1;
    else if (line.startsWith('-') && !line.startsWith('---')) deletions += 1;
  }
  return { additions, deletions };
}

function clearOutput() {
  dom.stats.style.display = 'none';
  dom.diffOutput.style.display = 'none';
  dom.diffOutput.innerHTML = '';
  dom.manualDiffBtn.style.display = 'none';
}

function showHint(message) {
  clearOutput();
  dom.hint.textContent = message;
  dom.hint.style.display = 'block';
}

function hideHint() {
  dom.hint.style.display = 'none';
}

function renderDiff() {
  if (typeof Diff === 'undefined' || typeof Diff2HtmlUI === 'undefined') {
    showHint('Failed to load diff libraries — reload the page.');
    return;
  }
  hideHint();

  const left = state.left.text;
  const right = state.right.text;

  if (!left && !right) {
    showHint('Paste content into both sides to see the diff.');
    return;
  }
  if (!left || !right) {
    showHint('Paste or drop content into the other side to compare.');
    return;
  }

  if (looksBinary(left) || looksBinary(right)) {
    showToast('Binary file not supported.', { error: true });
    showHint('Binary file not supported.');
    return;
  }

  const a = normalizeIfWhitespaceIgnored(left);
  const b = normalizeIfWhitespaceIgnored(right);

  if (a === b) {
    clearOutput();
    dom.hint.textContent = 'Files match — no differences.';
    dom.hint.style.display = 'block';
    return;
  }

  const patch = Diff.createTwoFilesPatch(
    state.left.filename || 'original',
    state.right.filename || 'changed',
    a,
    b,
    '',
    '',
    { context: 3 }
  );

  const { additions, deletions } = countAdditionsDeletions(patch);
  dom.stats.innerHTML = `<span class="additions">+${additions}</span><span class="deletions">−${deletions}</span>`;
  dom.stats.style.display = 'flex';

  dom.diffOutput.innerHTML = '';
  const ui = new Diff2HtmlUI(dom.diffOutput, patch, {
    outputFormat: state.viewMode,
    drawFileList: false,
    matching: 'words',
    synchronisedScroll: true,
    highlight: true,
    renderNothingWhenEmpty: false,
    fileContentToggle: false,
    fileListToggle: false,
    fileListStartVisible: false,
    diffStyle: 'word',
    colorScheme: state.isDarkMode ? 'dark' : 'light',
  });
  ui.draw();
  ui.highlightCode();

  if (state.language !== 'auto') {
    const codeCells = dom.diffOutput.querySelectorAll('.d2h-code-line-ctn, .d2h-code-line, td.d2h-code-line, .d2h-code-side-line');
    codeCells.forEach(cell => {
      cell.classList.remove('hljs');
      cell.querySelectorAll('.hljs').forEach(el => el.classList.remove('hljs'));
      try {
        const raw = cell.textContent;
        const firstChar = raw.charAt(0);
        const hasGutter = firstChar === '+' || firstChar === '-' || firstChar === ' ';
        const code = hasGutter ? raw.slice(1) : raw;
        const escapedGutter = hasGutter ? (firstChar === ' ' ? ' ' : firstChar) : '';
        const html = hljs.highlight(code, { language: state.language, ignoreIllegals: true }).value;
        cell.innerHTML = escapedGutter + html;
        cell.classList.add('hljs');
      } catch (err) {
        // ignore unrecognized language
      }
    });
  }

  dom.manualDiffBtn.style.display = 'none';
  dom.diffOutput.style.display = 'block';
}

function scheduleDiff() {
  clearTimeout(debounceTimer);

  const leftSize = state.left.text.length;
  const rightSize = state.right.text.length;

  if (leftSize > HARD_SIZE_LIMIT || rightSize > HARD_SIZE_LIMIT) {
    const offendingMB = ((Math.max(leftSize, rightSize)) / (1024 * 1024)).toFixed(1);
    showToast(`File too large (${offendingMB} MB) — max ${HARD_SIZE_LIMIT / (1024 * 1024)}MB`, { error: true });
    clearOutput();
    return;
  }

  if (leftSize > SOFT_SIZE_LIMIT || rightSize > SOFT_SIZE_LIMIT) {
    clearOutput();
    dom.hint.textContent = 'Large content detected — click Diff to run.';
    dom.hint.style.display = 'block';
    dom.manualDiffBtn.style.display = 'inline-block';
    return;
  }

  debounceTimer = setTimeout(renderDiff, DEBOUNCE_MS);
}

dom.manualDiffBtn.addEventListener('click', () => {
  clearTimeout(debounceTimer);
  dom.manualDiffBtn.style.display = 'none';
  renderDiff();
});

// view + settings controls
dom.viewMode.addEventListener('change', () => {
  state.viewMode = dom.viewMode.value;
  scheduleDiff();
});

dom.ignoreWhitespace.addEventListener('change', () => {
  state.ignoreWhitespace = dom.ignoreWhitespace.checked;
  scheduleDiff();
});

dom.languageSelect.addEventListener('change', () => {
  state.language = dom.languageSelect.value;
  scheduleDiff();
});

function applyTheme() {
  document.body.classList.toggle('light-theme', !state.isDarkMode);
  const hl = document.getElementById('hljs-theme');
  if (hl) {
    hl.href = state.isDarkMode
      ? 'https://cdnjs.cloudflare.com/ajax/libs/highlight.js/11.9.0/styles/github-dark.min.css'
      : 'https://cdnjs.cloudflare.com/ajax/libs/highlight.js/11.9.0/styles/github.min.css';
  }
}

applyTheme();

dom.toggleTheme.addEventListener('click', () => {
  state.isDarkMode = !state.isDarkMode;
  localStorage.setItem('theme', state.isDarkMode ? 'dark' : 'light');
  applyTheme();
  scheduleDiff();
});

function openHelp() {
  dom.shortcutsModal.style.display = 'flex';
}

function closeHelp() {
  dom.shortcutsModal.style.display = 'none';
}

dom.helpBtn.addEventListener('click', openHelp);
dom.closeModal.addEventListener('click', closeHelp);
dom.shortcutsModal.addEventListener('click', (event) => {
  if (event.target === dom.shortcutsModal) closeHelp();
});

function swapSides() {
  const left = { ...state.left };
  const right = { ...state.right };
  state.left = right;
  state.right = left;
  dom.leftText.value = state.left.text;
  dom.rightText.value = state.right.text;
  dom.leftLabel.textContent = state.left.filename || 'Original';
  dom.rightLabel.textContent = state.right.filename || 'Changed';
  scheduleDiff();
}

document.addEventListener('keydown', (event) => {
  if (event.defaultPrevented) return;

  // Esc — close modal first
  if (event.key === 'Escape') {
    if (dom.shortcutsModal.style.display !== 'none') {
      closeHelp();
      return;
    }
  }

  // ? — show shortcuts (no modifier, not in a text field)
  if (event.key === '?' && !event.ctrlKey && !event.metaKey && !event.altKey) {
    const inEditable = ['INPUT', 'TEXTAREA'].includes(document.activeElement?.tagName);
    if (!inEditable) {
      event.preventDefault();
      openHelp();
      return;
    }
  }

  // Ctrl/Cmd + O — open file for focused side (default left)
  if ((event.ctrlKey || event.metaKey) && event.key.toLowerCase() === 'o' && !event.shiftKey) {
    event.preventDefault();
    const side = document.activeElement === dom.rightText ? 'right' : 'left';
    dom[`fileInput${side === 'left' ? 'Left' : 'Right'}`].click();
    return;
  }

  // Ctrl/Cmd + D — toggle theme
  if ((event.ctrlKey || event.metaKey) && event.key.toLowerCase() === 'd') {
    event.preventDefault();
    dom.toggleTheme.click();
    return;
  }

  // Ctrl/Cmd + Enter — swap
  if ((event.ctrlKey || event.metaKey) && event.key === 'Enter') {
    event.preventDefault();
    swapSides();
    return;
  }
});

// file handler API — handle files opened from the OS
if ('launchQueue' in window) {
  window.launchQueue.setConsumer(async (launchParams) => {
    if (!launchParams.files || !launchParams.files.length) return;
    const files = [];
    for (const handle of launchParams.files) {
      files.push(await handle.getFile());
    }
    if (files[0]) {
      const text = await files[0].text();
      setSideText('left', text, files[0].name);
    }
    if (files[1]) {
      const text = await files[1].text();
      setSideText('right', text, files[1].name);
    }
  });
}

// initial render in case state is empty
scheduleDiff();

console.log('diff viewer initialized');
