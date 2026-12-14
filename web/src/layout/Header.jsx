import { SquarePen } from "lucide-react";
import { Link, useNavigate } from "react-router-dom";
import { ROUTES } from "@/constants/routes";
import { forgetChat } from "@/shared/currentChat";
import UserMenu from "./UserMenu";

// Top bar, 60px, fixed.
// - Tablets and up: the JOD web app style (jod-web: DashboardNavbar + DashboardLayout.css): soft shadow,
//   JOD wordmark + "AI Teaching Assistant" on the left, the teacher's name and Log out on the right.
// - Phones: clean, like Claude's app: ☰ menu (pages, past questions, account), the logo in the middle, and
//   "New question" on the right. Plain icons, a hairline border instead of the shadow.
// `start`: the ☰ menu (MobileMenu, see Layout).
export default function Header({ start = null }) {
  const navigate = useNavigate();
  const startNew = () => {
    forgetChat(); // same as "New question" in the history panel
    navigate(ROUTES.HOME, { state: { fresh: Date.now() } });
  };

  return (
    <header className="fixed inset-x-0 top-0 z-40 flex h-[60px] items-center gap-3 border-b border-[#eceef1] bg-white px-2 md:border-0 md:px-5 md:shadow-[0_2px_5px_rgba(0,0,0,0.1)]">
      {start}
      <Link
        to={ROUTES.HOME}
        className="flex items-center gap-3 rounded-md max-md:absolute max-md:left-1/2 max-md:-translate-x-1/2"
        aria-label="JOD AI Teaching Assistant, home"
      >
        <img src="/ic_launcher.png" width={40} height={40} alt="Joy of Drama" className="size-9 md:size-10" />
        <span className="hidden h-6 w-px bg-border md:block" aria-hidden="true" />
        <span className="hidden text-[15px] font-medium text-[#2c3e50] md:block">AI Teaching Assistant</span>
      </Link>

      {/* Phones: "New question" (name and Log out are in the ☰ menu). */}
      <button
        type="button"
        onClick={startNew}
        aria-label="New question"
        title="New question"
        className="ml-auto flex size-10 shrink-0 items-center justify-center rounded-full text-[#1f2937] transition-colors hover:bg-[#f3f4f6] active:bg-[#eceef1] md:hidden"
      >
        <SquarePen className="size-[21px]" strokeWidth={1.75} aria-hidden="true" />
      </button>

      <div className="ml-auto hidden md:block">
        <UserMenu />
      </div>
    </header>
  );
}
