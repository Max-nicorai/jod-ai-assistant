import { memo } from "react";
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

const NOT_RENDERED = ["img"];

// Renders the AI's markdown answers (headings, lists, tables). Raw HTML is not rendered,
// so answer text can't inject scripts. Pictures aren't either: the browser would load them straight away, so
// hidden instructions in an uploaded file could make an answer send the conversation to another website
// inside a picture's address. Answers never need pictures. Styles: `.prose-answer` in index.css.
// Shared because both the assistant and the history show answers.
// memo: while an answer streams in, the page updates many times a second; the finished answers above it
// keep their text, so they aren't formatted again each time.
function Markdown({ children, className, annotate = false }) {
  return (
    <div className={cn("prose-answer", className)}>
      <ReactMarkdown
        remarkPlugins={[remarkGfm]}
        disallowedElements={NOT_RENDERED}
        components={annotate ? ANNOTATED : undefined}
      >
        {children}
      </ReactMarkdown>
    </div>
  );
}

export default memo(Markdown);
