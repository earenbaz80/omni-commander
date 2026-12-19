import { StrictMode } from 'react';
import { createRoot } from 'react-dom/client';
import App from './App.tsx';
import { ErrorBoundary } from './components/ErrorBoundary';
import { installAndroidLocalApi } from './services/androidApi';
import './index.css';

// Inside the Android app the UI is packaged in the APK and /api/* is answered
// by the native filesystem bridge instead of a server on a PC.
installAndroidLocalApi();

createRoot(document.getElementById('root')!).render(
  <StrictMode>
    <ErrorBoundary>
      <App />
    </ErrorBoundary>
  </StrictMode>,
);
