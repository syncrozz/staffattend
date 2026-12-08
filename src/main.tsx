import { StrictMode } from 'react';
import { createRoot } from 'react-dom/client';
import App from './App.tsx';
import './index.css';
import { ErrorBoundary } from './components/ErrorBoundary';
import { AuthProvider } from './contexts/AuthContext';
import { InstitutionProvider } from './contexts/InstitutionContext';
import { PublicSessionReportView } from './components/PublicSessionReportView';
import { StaffPsadPortalView } from './components/StaffPsadPortalView';

const reportRoute = window.location.pathname.match(/^\/public-report(?:\/([^/]*))?\/?$/);
const staffPsadRoute = /^\/staff-psad\/?$/.test(window.location.pathname);
let publicReportSlug = null;
if (reportRoute) {
  try { publicReportSlug = decodeURIComponent(reportRoute[1]); } catch { publicReportSlug = ''; }
}

createRoot(document.getElementById('root')!).render(
  <StrictMode>
    <ErrorBoundary>
      {reportRoute ? <PublicSessionReportView slug={publicReportSlug || ''} /> : staffPsadRoute ? <StaffPsadPortalView /> : (
        <AuthProvider>
          <InstitutionProvider>
            <App />
          </InstitutionProvider>
        </AuthProvider>
      )}
    </ErrorBoundary>
  </StrictMode>
);
