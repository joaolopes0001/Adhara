import React from 'react';
import ReactDOM from 'react-dom/client';
// Before App, so the saved language is on <html lang> before React mounts.
import './i18n';
import App from './App';
import './style.css';
import './dark.css';
import './brand.css';
import './map-workspace.css';
import './changes.css';
import './diagnosis.css';
import './projects.css';
import './frame.css';
import './tour.css';
// The window measures its text to decide what gives way (the map's header line, the location, the bottom
// bar): it starts once the bundled Inter is loaded, so the first measures are those of the font on the
// screen. The file is local; a font that never arrives does not hold the window for more than 2 s.
const font = Promise.race([
  document.fonts?.load("400 12px 'Inter Variable'"),
  new Promise((done) => setTimeout(done, 2000)),
]).catch(() => undefined);
void font.then(() =>
  ReactDOM.createRoot(document.getElementById('root')!).render(
    <React.StrictMode>
      <App />
    </React.StrictMode>,
  ),
);
