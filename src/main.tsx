import { StrictMode } from 'react';
import { createRoot } from 'react-dom/client';

const root = createRoot(document.getElementById('root')!);

// #engine keeps the Version A engine demo reachable.
if (location.hash === '#engine') {
  void Promise.all([import('./demo/EngineDemo'), import('./demo/demo.css')]).then(([m]) =>
    root.render(
      <StrictMode>
        <m.EngineDemo />
      </StrictMode>,
    ),
  );
} else {
  void Promise.all([import('./editor/App'), import('./editor/editor.css')]).then(([m]) =>
    root.render(
      <StrictMode>
        <m.App />
      </StrictMode>,
    ),
  );
}
