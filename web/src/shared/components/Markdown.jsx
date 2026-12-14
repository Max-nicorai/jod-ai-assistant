import ReactMarkdown from "react-markdown";
import remarkGfm from "remark-gfm";
import { cn } from "@/lib/utils";

// Block elements that can be selected to "change this part". With `annotate`, each one carries its
// position in the Markdown text (data-md-start / data-md-end, from react-markdown's syntax tree), so a
// selection on screen can be turned back into the exact part of the answer's text.
const BLOCKS = ["p", "li", "h1", "h2", "h3", "h4", "h5", "h6", "blockquote", "pre", "table"];
const ANNOTATED = Object.fromEntries(
  BLOCKS.map((Tag) => [
    Tag,
    // eslint-disable-next-line no-unused-vars -- `node` must not reach the DOM
    ({ node, ...props }) => (
      <Tag data-md-start={node?.position?.start.offset} data-md-end={node?.position?.end.offset} {...props} />
    ),
  ])
);

// Renders the AI's markdown answers (headings, lists, tables). Raw HTML is not rendered,
// so answer text can't inject scripts. Styles: `.prose-answer` in index.css.
// Shared because both the assistant and the history show answers.
export default function Markdown({ children, className, annotate = false }) {
  return (
    <div className={cn("prose-answer", className)}>
      <ReactMarkdown remarkPlugins={[remarkGfm]} components={annotate ? ANNOTATED : undefined}>
        {children}
      </ReactMarkdown>
    </div>
  );
}
