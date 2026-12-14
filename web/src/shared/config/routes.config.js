import { FolderOpen, MessageCircle } from "lucide-react";
import { ROUTES } from "@/constants/routes";

// Main navigation, used by the Sidebar (tablets and up) and the ☰ menu (layout/MobileMenu, phones).
// Past questions are in the panel on the Ask page (features/history/components/HistorySidebar).
export const NAV = [
  { to: ROUTES.HOME, label: "Ask", icon: MessageCircle, end: true },
  { to: ROUTES.DOCUMENTS, label: "Documents", icon: FolderOpen, end: false },
];
