import { Loader2, LogOut, UserRound } from "lucide-react";
import { useDispatch } from "react-redux";
import { useNavigate } from "react-router-dom";
import { toast } from "sonner";
import { baseApi } from "@/api/baseApi";
import { Button } from "@/components/ui/button";
import { ROUTES } from "@/constants/routes";
import { useGetMeQuery, useLogoutMutation } from "@/features/auth/authApi";
import { forgetChat } from "@/shared/currentChat";
import { getApiErrorMessage } from "@/utils/getApiErrorMessage";

/**
 * Who is logged in, and "Log out".
 * `variant`: "bar" = top bar, right (tablets and up) · "menu" = a full-width row at the bottom of the ☰ menu (phones).
 */
export default function UserMenu({ variant = "bar" }) {
  const { data } = useGetMeQuery();
  const [logout, { isLoading }] = useLogoutMutation();
  const dispatch = useDispatch();
  const navigate = useNavigate();
  const user = data?.user;
  if (!user) return null;

  async function handleLogout() {
    try {
      await logout().unwrap();
    } catch (err) {
      toast.error(getApiErrorMessage(err, "Couldn't log out. Please try again."));
      return;
    }
    forgetChat(); // the open conversation isn't carried over to the next login
    navigate(ROUTES.LOGIN, { replace: true });
    dispatch(baseApi.util.resetApiState()); // drop everything cached for this session
  }

  const logoutIcon = isLoading ? <Loader2 className="animate-spin" aria-hidden="true" /> : <LogOut aria-hidden="true" />;

  if (variant === "menu") {
    return (
      <div className="flex items-center gap-3">
        <span className="flex size-9 shrink-0 items-center justify-center rounded-full bg-brand-soft text-sm font-medium text-brand-strong" aria-hidden="true">
          {user.name?.trim()?.[0]?.toUpperCase() || <UserRound className="size-4" />}
        </span>
        <span className="min-w-0 flex-1 truncate text-[15px] text-[#1f2937]" title={user.username}>
          {user.name}
        </span>
        <Button variant="ghost" size="sm" onClick={handleLogout} disabled={isLoading} className="text-[#4b5563]">
          {logoutIcon}
          Log out
        </Button>
      </div>
    );
  }

  return (
    <div className="flex items-center gap-2">
      <span className="hidden items-center gap-2 text-sm text-[#4b5563] sm:flex">
        <span className="flex size-8 items-center justify-center rounded-full bg-brand-soft text-brand-strong" aria-hidden="true">
          <UserRound className="size-4" />
        </span>
        <span className="max-w-40 truncate" title={user.username}>
          {user.name}
        </span>
      </span>
      <Button variant="ghost" size="sm" onClick={handleLogout} disabled={isLoading} className="text-[#4b5563]" aria-label="Log out">
        {logoutIcon}
        <span className="hidden sm:inline">Log out</span>
      </Button>
    </div>
  );
}
