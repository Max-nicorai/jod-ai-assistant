import { Navigate, Outlet, useLocation } from "react-router-dom";
import PageLoader from "@/components/loaders/PageLoader";
import { Button } from "@/components/ui/button";
import { ROUTES } from "@/constants/routes";
import { useGetMeQuery } from "@/features/auth/authApi";
import { getApiErrorMessage } from "@/utils/getApiErrorMessage";

/**
 * Pages only for logged-in teachers (all of them, apart from the login page). Nobody logged in →
 * the login page, which comes back here afterwards (?redirect=). While checking: a loader.
 */
export default function PrivateRoute() {
  const location = useLocation();
  const { data, error, isLoading, isFetching, refetch } = useGetMeQuery();

  if (isLoading) return <PageLoader />;
  if (error) {
    return (
      <div className="flex min-h-svh flex-col items-center justify-center gap-3 p-6 text-center" role="alert">
        <p className="text-sm text-[#333]">{getApiErrorMessage(error, "Couldn't check your login.")}</p>
        <Button variant="outline" onClick={refetch} disabled={isFetching}>
          Try again
        </Button>
      </div>
    );
  }
  if (!data?.user) {
    const here = `${location.pathname}${location.search}${location.hash}`;
    const search = here === ROUTES.HOME ? "" : `?redirect=${encodeURIComponent(here)}`;
    return <Navigate to={`${ROUTES.LOGIN}${search}`} replace />;
  }
  return <Outlet />;
}
