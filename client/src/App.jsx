import { Navigate, Route, Routes } from 'react-router-dom';
import { AuthProvider } from './context/AuthContext.jsx';
import { NotificationProvider } from './context/NotificationContext.jsx';
import { ROLES } from './constants/roles.js';
import { AppLayout } from './components/AppLayout.jsx';
import { RequireAuth, RequireRole } from './components/ProtectedRoute.jsx';
import { LoginPage } from './pages/LoginPage.jsx';
import { DashboardPage } from './pages/DashboardPage.jsx';
import { UsersPage } from './pages/UsersPage.jsx';
import { BatchesPage } from './pages/BatchesPage.jsx';
import { BatchDetailPage } from './pages/BatchDetailPage.jsx';
import { BatchReportPage } from './pages/BatchReportPage.jsx';
import { InspectionsPage } from './pages/InspectionsPage.jsx';
import { InspectionFormPage } from './pages/InspectionFormPage.jsx';
import { InspectionDetailPage } from './pages/InspectionDetailPage.jsx';
import { InspectionReportPage } from './pages/InspectionReportPage.jsx';
import { YarnInspectionsPage } from './pages/YarnInspectionsPage.jsx';
import { YarnInspectionFormPage } from './pages/YarnInspectionFormPage.jsx';
import { YarnInspectionDetailPage } from './pages/YarnInspectionDetailPage.jsx';
import { HistoryPage } from './pages/HistoryPage.jsx';
import { ReportsPage } from './pages/ReportsPage.jsx';

export function AppRoutes() {
  return (
    <Routes>
      <Route path="/login" element={<LoginPage />} />

      <Route element={<RequireAuth />}>
        <Route element={<AppLayout />}>
          <Route path="/" element={<DashboardPage />} />
          <Route path="/batches" element={<BatchesPage />} />
          <Route path="/batches/:id" element={<BatchDetailPage />} />
          <Route path="/batches/:id/report" element={<BatchReportPage />} />
          <Route path="/inspections" element={<InspectionsPage />} />
          <Route element={<RequireRole allowedRoles={[ROLES.PRODUCTION_INSPECTOR]} />}>
            <Route path="/inspections/new" element={<InspectionFormPage />} />
            <Route path="/inspections/:id/edit" element={<InspectionFormPage />} />
          </Route>
          <Route path="/inspections/:id" element={<InspectionDetailPage />} />
          <Route path="/inspections/:id/report" element={<InspectionReportPage />} />
          <Route path="/yarn-inspections" element={<YarnInspectionsPage />} />
          <Route element={<RequireRole allowedRoles={[ROLES.PRODUCTION_INSPECTOR]} />}>
            <Route path="/yarn-inspections/new" element={<YarnInspectionFormPage />} />
            <Route path="/yarn-inspections/:id/edit" element={<YarnInspectionFormPage />} />
          </Route>
          <Route path="/yarn-inspections/:id" element={<YarnInspectionDetailPage />} />
          <Route
            path="/yarn-inspections/:id/report"
            element={<InspectionReportPage kind="yarn" />}
          />
          <Route path="/history" element={<HistoryPage />} />
          <Route path="/reports" element={<ReportsPage />} />

          <Route element={<RequireRole allowedRoles={[ROLES.ADMIN]} />}>
            <Route path="/users" element={<UsersPage />} />
          </Route>

          <Route path="*" element={<Navigate to="/" replace />} />
        </Route>
      </Route>
    </Routes>
  );
}

export default function App() {
  return (
    <AuthProvider>
      <NotificationProvider>
        <AppRoutes />
      </NotificationProvider>
    </AuthProvider>
  );
}
