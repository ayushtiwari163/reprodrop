import "@reprodrop/ui/tokens.css";
import "@reprodrop/ui/base.css";
import "@reprodrop/ui/components.css";
import "./styles/app.css";

import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { StrictMode } from "react";
import { createRoot } from "react-dom/client";
import { createBrowserRouter, Navigate, RouterProvider } from "react-router";
import { AppShell } from "./components/AppShell";
import { ToastProvider } from "./components/Toast";
import { ApiError } from "./lib/api";
import { RequireAuth } from "./lib/session";
import { initTheme } from "./lib/theme";
import { DashboardPage } from "./pages/Dashboard";
import { InstanceHomePage } from "./pages/InstanceHome";
import { IntegrationsPage } from "./pages/Integrations";
import { LoginPage, SignupPage } from "./pages/Auth";
import { MockJiraIssuePage } from "./pages/MockJiraIssue";
import { NotFoundPage } from "./pages/NotFound";
import { PrivacyPage } from "./pages/Privacy";
import { ReportDetailPage } from "./pages/ReportDetail";
import { ReportsPage } from "./pages/Reports";
import { SettingsPage } from "./pages/Settings";
import { SharedReportPage } from "./pages/SharedReport";

initTheme();

const queryClient = new QueryClient({
  defaultOptions: {
    queries: {
      retry: (count, error) =>
        !(error instanceof ApiError && error.status >= 400 && error.status < 500) && count < 2,
      refetchOnWindowFocus: false,
    },
  },
});

const router = createBrowserRouter([
  { path: "/", element: <InstanceHomePage /> },
  { path: "/login", element: <LoginPage /> },
  { path: "/signup", element: <SignupPage /> },
  { path: "/share/:token", element: <SharedReportPage /> },
  {
    element: (
      <RequireAuth>
        <AppShell />
      </RequireAuth>
    ),
    children: [
      { path: "/dashboard", element: <DashboardPage /> },
      { path: "/reports", element: <ReportsPage /> },
      { path: "/reports/:id", element: <ReportDetailPage /> },
      { path: "/integrations", element: <IntegrationsPage /> },
      { path: "/integrations/jira/mock/browse/:key", element: <MockJiraIssuePage /> },
      { path: "/settings", element: <SettingsPage /> },
      { path: "/settings/privacy", element: <PrivacyPage /> },
      { path: "/app", element: <Navigate to="/dashboard" replace /> },
    ],
  },
  { path: "*", element: <NotFoundPage /> },
]);

createRoot(document.getElementById("root")!).render(
  <StrictMode>
    <QueryClientProvider client={queryClient}>
      <ToastProvider>
        <RouterProvider router={router} />
      </ToastProvider>
    </QueryClientProvider>
  </StrictMode>,
);
