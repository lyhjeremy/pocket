import { StrictMode } from 'react';
import { createRoot } from 'react-dom/client';
import './ui/app.css';
import './ui/art.css';
import { I18nProvider } from './i18n';
import { App } from './App';

createRoot(document.getElementById('root')!).render(
  <StrictMode>
    <I18nProvider>
      <App />
    </I18nProvider>
  </StrictMode>,
);
