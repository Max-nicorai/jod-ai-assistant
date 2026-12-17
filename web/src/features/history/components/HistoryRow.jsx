import { Ellipsis, Paperclip, Pencil, Pin, PinOff, Trash2 } from "lucide-react";
import { useRef, useState } from "react";
import { NavLink, useLocation, useNavigate } from "react-router-dom";
import { toast } from "sonner";
import { Button } from "@/components/ui/button";
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuSeparator,
  DropdownMenuTrigger,
} from "@/components/ui/dropdown-menu";
import { ROUTES, historyItemPath } from "@/constants/routes";
import { cn } from "@/lib/utils";
import { forgetChat, freshPage, rememberedChat } from "@/shared/currentChat";
import { getApiErrorMessage } from "@/utils/getApiErrorMessage";
import { displayName } from "../format";
import { useDeleteHistoryItemMutation, useUpdateHistoryItemMutation } from "../historyApi";

const MAX_TITLE_CHARS = 100; // same limit as the server

/**
 * One past question in the history panel: its name (a link) and a "⋯" menu that appears on hover or
 * keyboard focus (always on touch screens) with:
 * - Rename: the name becomes a text box right in the row. Enter or clicking away saves, Esc cancels,
 *   and an empty name shows the question again. Only the panel's name changes, not the question.
 * - Pin / Unpin: pinned conversations stay at the top of the panel (see HistorySidebar).
 * - Delete: asks first, right in the row. Deleting the question that's open goes back to the Ask page.
 * The conversation open on the Ask page links back there (not to its read-only page), so the
 * teacher can carry on with it after looking at other questions.
 */
export default function HistoryRow({ item }) {
  const { pathname } = useLocation();
  const navigate = useNavigate();
  const [mode, setMode] = useState("view"); // "view" | "rename" | "confirmDelete"
  const [deleteItem, { isLoading: isDeleting }] = useDeleteHistoryItemMutation();
  const [updateItem] = useUpdateHistoryItemMutation();
  const menuRef = useRef(null);
  const nextMode = useRef(null); // what Rename / Delete in the menu opens, once the menu has closed
  const isCurrent = item.id === rememberedChat();
  const path = isCurrent ? ROUTES.HOME : historyItemPath(item.id);
  const hasFiles = item.files?.length > 0;
  const name = displayName(item);

  // Back to the normal row, with keyboard focus on the ⋯ button (where the teacher was).
  function backToView() {
    setMode("view");
    requestAnimationFrame(() => menuRef.current?.focus());
  }

  async function update(changes, failMessage) {
    try {
      await updateItem({ id: item.id, ...changes }).unwrap();
      return true;
    } catch (err) {
      toast.error(getApiErrorMessage(err, failMessage));
      return false;
    }
  }

  async function togglePin() {
    if (await update({ pinned: !item.pinned }, "Couldn't change the pin.")) {
      toast.success(item.pinned ? "Unpinned" : "Pinned to the top");
    }
  }

  async function saveName(text) {
    const title = text.replace(/\s+/g, " ").trim();
    backToView();
    if (title === (item.title || "") || (!item.title && title === item.question)) return; // nothing changed
    await update({ title }, "Couldn't rename it.");
  }

  async function remove() {
    const isOpen = pathname === path;
    try {
      await deleteItem(item.id).unwrap();
      toast.success("Deleted from your history");
      if (isCurrent) forgetChat(); // the Ask page's conversation is gone: it starts over
      if (isOpen) navigate(ROUTES.HOME, isCurrent ? freshPage() : undefined);
    } catch (err) {
      toast.error(getApiErrorMessage(err, "Couldn't delete it."));
      backToView();
    }
  }

  if (mode === "rename") {
    return <RenameBox name={name} question={item.question} onSave={saveName} onCancel={backToView} />;
  }

  if (mode === "confirmDelete") {
    return (
      <div
        role="group"
        aria-label="Confirm delete"
        data-closes-on-esc // so Esc here doesn't also stop an answer being written
        onKeyDown={(e) => e.key === "Escape" && !isDeleting && backToView()}
        className="rounded-md bg-[#f2f2f2] px-3 py-2"
      >
        <p className="truncate text-sm text-[#1f2937]" title={name}>
          Delete "{name}"?
        </p>
        {hasFiles && <p className="text-xs text-muted-foreground">Its attached files are deleted too.</p>}
        <div className="mt-2 flex gap-2">
          <Button variant="destructive" size="xs" onClick={remove} disabled={isDeleting}>
            {isDeleting ? "Deleting…" : "Delete"}
          </Button>
          {/* Focus lands on Cancel, so pressing Enter by accident never deletes. */}
          <Button variant="outline" size="xs" onClick={backToView} disabled={isDeleting} autoFocus>
            Cancel
          </Button>
        </div>
      </div>
    );
  }

  return (
    <div className="group relative">
      <NavLink
        to={path}
        end={isCurrent}
        title={isCurrent ? `${name} (open on the Ask page)` : name}
        className={({ isActive }) =>
          cn(
            "flex items-center gap-1.5 rounded-md py-2 pr-9 pl-3 text-sm transition-colors",
            isActive ? "bg-brand-soft font-medium text-brand-strong" : "text-[#1f2937] hover:bg-[#f2f2f2]",
            item.offTopic && !isActive && "text-muted-foreground"
          )
        }
      >
        <span className="min-w-0 flex-1 truncate">{name}</span>
        {hasFiles && <Paperclip className="size-3.5 shrink-0 opacity-60" aria-label="Has files" />}
      </NavLink>
      <DropdownMenu modal={false}>
        <DropdownMenuTrigger asChild>
          <button
            ref={menuRef}
            type="button"
            aria-label={`More options for "${name}"`}
            title="More options"
            className={cn(
              "absolute top-1/2 right-1.5 -translate-y-1/2 rounded p-1.5 text-muted-foreground transition-opacity",
              "opacity-0 group-focus-within:opacity-100 group-hover:opacity-100 data-[state=open]:opacity-100 [@media(hover:none)]:opacity-100",
              "hover:bg-white hover:text-[#1f2937] focus-visible:opacity-100 focus-visible:ring-2 focus-visible:ring-brand/30 focus-visible:outline-none"
            )}
          >
            <Ellipsis className="size-4" aria-hidden="true" />
          </button>
        </DropdownMenuTrigger>
        {/* Rename / Delete switch the row only after the menu has closed, so their box keeps the keyboard
            focus (the menu would otherwise put it back on ⋯). */}
        <DropdownMenuContent
          align="start"
          side="right"
          className="w-44"
          onCloseAutoFocus={(e) => {
            if (!nextMode.current) return;
            e.preventDefault();
            setMode(nextMode.current);
            nextMode.current = null;
          }}
        >
          <DropdownMenuItem onSelect={() => (nextMode.current = "rename")}>
            <Pencil aria-hidden="true" /> Rename
          </DropdownMenuItem>
          <DropdownMenuItem onSelect={togglePin}>
            {item.pinned ? (
              <>
                <PinOff aria-hidden="true" /> Unpin
              </>
            ) : (
              <>
                <Pin aria-hidden="true" /> Pin to the top
              </>
            )}
          </DropdownMenuItem>
          <DropdownMenuSeparator />
          <DropdownMenuItem variant="destructive" onSelect={() => (nextMode.current = "confirmDelete")}>
            <Trash2 aria-hidden="true" /> Delete
          </DropdownMenuItem>
        </DropdownMenuContent>
      </DropdownMenu>
    </div>
  );
}

// The row while it's being renamed: a text box with the current name, selected so typing replaces it.
function RenameBox({ name, question, onSave, onCancel }) {
  const [text, setText] = useState(name);
  const done = useRef(false); // Enter saves and the box then loses focus: save only once

  const finish = (save) => {
    if (done.current) return;
    done.current = true;
    if (save) onSave(text);
    else onCancel();
  };

  return (
    <form
      onSubmit={(e) => {
        e.preventDefault();
        finish(true);
      }}
      className="px-1 py-0.5"
    >
      <input
        value={text}
        data-closes-on-esc // so Esc here doesn't also stop an answer being written
        onChange={(e) => setText(e.target.value)}
        onBlur={() => finish(true)}
        onKeyDown={(e) => {
          if (e.key === "Escape") {
            e.preventDefault();
            finish(false);
          }
        }}
        onFocus={(e) => e.target.select()}
        autoFocus
        maxLength={MAX_TITLE_CHARS}
        aria-label="New name for this conversation"
        placeholder={question}
        className="h-8 w-full rounded-md border border-brand bg-white px-2 text-sm text-[#1f2937] outline-none focus-visible:ring-2 focus-visible:ring-brand/20"
      />
      <p className="px-1 pt-1 text-[11px] text-muted-foreground">Enter to save · Esc to cancel · empty = the question</p>
    </form>
  );
}
