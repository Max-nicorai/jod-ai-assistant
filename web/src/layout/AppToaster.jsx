import { CircleCheckIcon, InfoIcon, Loader2Icon, OctagonXIcon, TriangleAlertIcon } from "lucide-react";
import { Toaster } from "sonner";

// The small pop-up messages ("Copied", "Deleted 3 questions…"), in JOD's colours and always light like the JOD
// web app. Uses sonner directly instead of shadcn's generated components/ui/sonner.jsx: that one asks next-themes
// for the theme, and this app has no dark mode.
const icons = {
  success: <CircleCheckIcon className="size-4" />,
  info: <InfoIcon className="size-4" />,
  warning: <TriangleAlertIcon className="size-4" />,
  error: <OctagonXIcon className="size-4" />,
  loading: <Loader2Icon className="size-4 animate-spin" />,
};

const style = {
  "--normal-bg": "var(--popover)",
  "--normal-text": "var(--popover-foreground)",
  "--normal-border": "var(--border)",
  "--border-radius": "var(--radius)",
};

export default function AppToaster() {
  return <Toaster theme="light" position="bottom-center" className="toaster group" icons={icons} style={style} />;
}
