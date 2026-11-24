import { StrictMode } from 'react';
import { createRoot } from 'react-dom/client';
import { BrowserRouter } from 'react-router-dom';
import { AuthProvider } from './lib/auth';
import { PlatformStatusProvider } from './lib/status';
import { App } from './App';
import { AppStatus } from './components/AppStatus';
import '@fontsource-variable/bricolage-grotesque';
import '@fontsource/figtree/400.css';
import '@fontsource/figtree/500.css';
import '@fontsource/figtree/600.css';
import '@fontsource/dm-mono/400.css';
import '@fontsource/dm-mono/500.css';
import './index.css';

createRoot(document.getElementById('root')!).render(
  <StrictMode>
    <BrowserRouter>
      <PlatformStatusProvider>
        <AuthProvider>
          <App />
          <AppStatus />
        </AuthProvider>
      </PlatformStatusProvider>
    </BrowserRouter>
  </StrictMode>,
);
