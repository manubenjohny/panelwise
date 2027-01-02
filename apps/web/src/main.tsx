import { StrictMode } from 'react';
import { createRoot } from 'react-dom/client';

// 100% Local Bundled Fonts (zero external CDN calls, strictly offline-safe)
import '@fontsource/ibm-plex-sans/400.css';
import '@fontsource/ibm-plex-sans/500.css';
import '@fontsource/ibm-plex-sans/600.css';
import '@fontsource/ibm-plex-sans/700.css';
import '@fontsource/ibm-plex-mono/400.css';
import '@fontsource/ibm-plex-mono/500.css';
import '@fontsource/ibm-plex-mono/600.css';
import '@fontsource/ibm-plex-mono/700.css';
import '@fontsource/source-sans-3/400.css';
import '@fontsource/source-sans-3/500.css';
import '@fontsource/source-sans-3/600.css';
import '@fontsource/source-sans-3/700.css';
import '@fontsource/source-code-pro/400.css';
import '@fontsource/source-code-pro/500.css';
import '@fontsource/source-code-pro/600.css';
import '@fontsource/source-code-pro/700.css';

import './styles/studio.css';
import './styles/app-shell.css';
import './styles/excel-import.css';
import './styles/nonlinear-fit.css';
import './styles/analysis-dialogs.css';
import './styles/results-sheet.css';
import './styles/plain.css';
import './styles/welcome.css';
import './styles/colour.css';
import './styles/phone.css';
import { App } from './App';
import { DrawingWindow } from './components/figure/DrawingWindow';
import { drawPictureTextWithScreenFonts } from './store/canvasText';
import { drawingAddress } from './store/drawingLink';
import { keepPageSizeInSafari } from './store/phone';
import { getInitialFontPreset, getInitialTheme } from './store/workspaceStore';

drawPictureTextWithScreenFonts();
keepPageSizeInSafari();

// Restore persisted appearance preferences synchronously before first React paint
// (kept in module script rather than inline HTML script to honor strict Tauri CSP `script-src 'self'`)
if (typeof document !== 'undefined') {
  const initialTheme = getInitialTheme();
  const initialFont = getInitialFontPreset();
  document.documentElement.setAttribute('data-font-preset', initialFont);
  document.documentElement.style.background = initialTheme === 'dark' ? '#0c0c0e' : '#f4f4f2';
}

const rootEl = document.getElementById('root');
// A window of a drawing shows its drawing page only; the project stays with the window that opened it.
const drawing = drawingAddress(window.location.search);
if (rootEl) {
  createRoot(rootEl).render(<StrictMode>{drawing ? <DrawingWindow address={drawing} /> : <App />}</StrictMode>);
}
