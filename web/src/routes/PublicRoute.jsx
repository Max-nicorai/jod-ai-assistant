import { Navigate, useSearchParams } from "react-router-dom";
import PageLoader from "@/components/loaders/PageLoader";
import { useGetMeQuery } from "@/features/auth/authApi";
import { getSafeRedirect } from "@/utils/getSafeRedirect";

/**
 * Pages only for teachers who aren't logged in (the login page). Logged in (already, or just now) →
 * straight on to the page they wanted (?redirect=, checked by getSafeRedirect) or the Ask page.
 * If the check fails (e.g. the server is down) the page still shows: the login form reports it.
 */
export default function PublicRoute({ children }) {
  const [params] = useSearchParams();
  const { data, isLoading } = useGetMeQuery();

  if (isLoading) return <PageLoader />;
  if (data?.user) return <Navigate to={getSafeRedirect(params.get("redirect"))} replace />;
  return children;
}
