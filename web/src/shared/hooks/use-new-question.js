import { useCallback } from "react";
import { useNavigate } from "react-router-dom";
import { ROUTES } from "@/constants/routes";
import { forgetChat, freshPage } from "@/shared/currentChat";

/** What every "New question" button does: forget the open conversation and show an empty Ask page. */
export function useNewQuestion() {
  const navigate = useNavigate();
  return useCallback(() => {
    forgetChat(); // before navigating, so the history panel stops highlighting the old conversation at once
    navigate(ROUTES.HOME, freshPage());
  }, [navigate]);
}
