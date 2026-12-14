import { Suspense } from "react";
import { Navigate, Route, Routes, useLocation } from "react-router-dom";
import PageLoader from "@/components/loaders/PageLoader";
import { ROUTES } from "@/constants/routes";
import Layout from "@/layout/Layout";
import LazyErrorBoundary from "@/utils/LazyErrorBoundary";
import { lazyWithRetry } from "@/utils/lazyWithRetry";
import PrivateRoute from "./PrivateRoute";
import PublicRoute from "./PublicRoute";

// Every page is lazy-loaded: the browser downloads a page's code only when it's opened.
const LoginPage = lazyWithRetry(() => import("@/features/auth/pages/LoginPage"));
const AssistantPage = lazyWithRetry(() => import("@/features/assistant/pages/AssistantPage"));
const HistoryItemPage = lazyWithRetry(() => import("@/features/history/pages/HistoryItemPage"));
const DocumentsPage = lazyWithRetry(() => import("@/features/documents/pages/DocumentsPage"));
const NotFound = lazyWithRetry(() => import("@/layout/NotFound"));

// The login page is the only page open to everyone (PublicRoute: logged-in teachers skip it).
// Every other page needs a login (PrivateRoute: otherwise → the login page, and back afterwards).
export default function AppRoutes() {
  const location = useLocation();
  return (
    <LazyErrorBoundary resetKey={location.pathname}>
      <Suspense fallback={<PageLoader />}>
        <Routes>
          <Route
            path={ROUTES.LOGIN}
            element={
              <PublicRoute>
                <LoginPage />
              </PublicRoute>
            }
          />
          <Route element={<PrivateRoute />}>
            <Route element={<Layout />}>
              {/* "New question" navigates here with a fresh state.fresh value, so the page starts over. */}
              <Route index element={<AssistantPage key={location.state?.fresh ?? "ask"} />} />
              {/* Past questions are listed in the panel on the Ask page; old /history links go there. */}
              <Route path={ROUTES.HISTORY} element={<Navigate to={ROUTES.HOME} replace />} />
              <Route path={ROUTES.HISTORY_ITEM} element={<HistoryItemPage />} />
              <Route path={ROUTES.DOCUMENTS} element={<DocumentsPage />} />
              <Route path="*" element={<NotFound />} />
            </Route>
          </Route>
        </Routes>
      </Suspense>
    </LazyErrorBoundary>
  );
}
