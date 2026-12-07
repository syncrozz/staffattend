import { StrictMode } from 'react';
import { createRoot } from 'react-dom/client';
import App from './App.tsx';
import './index.css';
import { ErrorBoundary } from './components/ErrorBoundary';
import { AuthProvider } from './contexts/AuthContext';
import { InstitutionProvider } from './contexts/InstitutionContext';
import { PublicSessionReportView } from './components/PublicSessionReportView';

const reportRoute = window.location.pathname.match(/^\/public-report(?:\/([^/]*))?\/?$/);
let publicReportSlug = null;
if (reportRoute) {
  try { publicReportSlug = decodeURIComponent(reportRoute[1]); } catch { publicReportSlug = ''; }
}

createRoot(document.getElementById('root')!).render(
  <StrictMode>
    <ErrorBoundary>
      {reportRoute ? <PublicSessionReportView slug={publicReportSlug || ''} /> : (
        <AuthProvider>
          <InstitutionProvider>
            <App />
          </InstitutionProvider>
        </AuthProvider>
      )}
    </ErrorBoundary>
  </StrictMode>
);
