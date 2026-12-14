import { StrictMode } from 'react';
import { createRoot } from 'react-dom/client';
import { EngineDemo } from './demo/EngineDemo';
import './demo/demo.css';

createRoot(document.getElementById('root')!).render(
  <StrictMode>
    <EngineDemo />
  </StrictMode>,
);
