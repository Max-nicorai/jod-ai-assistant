import { Avatar, AvatarFallback, AvatarImage } from "@/components/ui/avatar";
import { Tooltip, TooltipContent, TooltipProvider, TooltipTrigger } from "@/components/ui/tooltip";
import { cn } from "@/lib/utils";

// The parts of prompt-kit's "message" that the chat uses. Our own copy instead of the generated
// components/ui/message.jsx, because that one also brings prompt-kit's Markdown and the packages it needs
// (marked, shiki, remark-breaks), which the app doesn't use: answers are shown with shared/components/Markdown.

/** One turn in the chat: the avatar and the text side by side. */
export function Message({ children, className, ...props }) {
  return (
    <div className={cn("flex gap-3", className)} {...props}>
      {children}
    </div>
  );
}

export function MessageAvatar({ src, alt, fallback, className }) {
  return (
    <Avatar className={cn("h-8 w-8 shrink-0", className)}>
      <AvatarImage src={src} alt={alt} />
      {fallback && <AvatarFallback>{fallback}</AvatarFallback>}
    </Avatar>
  );
}

/** The row of buttons under a message. */
export function MessageActions({ children, className, ...props }) {
  return (
    <div className={cn("flex items-center gap-2 text-muted-foreground", className)} {...props}>
      {children}
    </div>
  );
}

/** One button in that row, with a tooltip saying what it does. */
export function MessageAction({ tooltip, children, side = "top" }) {
  return (
    <TooltipProvider>
      <Tooltip>
        <TooltipTrigger asChild>{children}</TooltipTrigger>
        <TooltipContent side={side}>{tooltip}</TooltipContent>
      </Tooltip>
    </TooltipProvider>
  );
}
