import React from 'react';
import ReactDOM from 'react-dom/client';
import Root from './Root';
import { ErrorBoundary } from './ErrorBoundary';
import '@fontsource/syne/600.css';
import '@fontsource/syne/800.css';
import '@fontsource/instrument-sans/500.css';
import '@fontsource/instrument-sans/700.css';
import './console/base.css';
import './console/tokens.css';
import './console/console.css';

ReactDOM.createRoot(document.getElementById('root')!).render(
  <React.StrictMode>
    <ErrorBoundary>
      <Root />
    </ErrorBoundary>
  </React.StrictMode>
);
