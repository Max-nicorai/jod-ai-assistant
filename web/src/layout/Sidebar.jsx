import { NavLink } from "react-router-dom";
import { cn } from "@/lib/utils";
import { NAV } from "@/shared/config/routes.config";

// Left icon sidebar in the JOD web app style (jod-web: Sidebar.css): 5rem wide, white, icon above
// label, active link = light pink background + pink text + pink bar on the right. Hidden on phones.
export default function Sidebar() {
  return (
    <nav
      aria-label="Main navigation"
      className="fixed top-[60px] bottom-0 left-0 z-30 hidden w-20 bg-white shadow-[2px_0_5px_rgba(0,0,0,0.1)] md:block"
    >
      <ul>
        {NAV.map(({ to, label, icon: Icon, end }) => (
          <li key={to}>
            <NavLink
              to={to}
              end={end}
              className={({ isActive }) =>
                cn(
                  "flex w-full flex-col items-center gap-1.5 border-r-4 border-transparent py-[15px] text-xs text-[#2c3e50] transition-colors hover:bg-[#f2f2f2] hover:text-brand-strong",
                  isActive && "border-brand-strong bg-brand-soft text-brand-strong hover:bg-brand-soft"
                )
              }
            >
              <Icon className="size-[22px]" aria-hidden="true" />
              <span>{label}</span>
            </NavLink>
          </li>
        ))}
      </ul>
    </nav>
  );
}
