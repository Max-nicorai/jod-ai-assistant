/**
 * The "Sources (n)" list under an answer: which JOD book and page each [S1]…[S5] came from (FR6).
 * Shared because the assistant and the history both show answers with their sources.
 */
export default function AnswerSources({ sources }) {
  if (!sources?.length) return null;
  return (
    <details className="mt-5 text-sm text-muted-foreground">
      <summary className="cursor-pointer select-none hover:text-foreground">Sources ({sources.length})</summary>
      <ul className="mt-2 space-y-1 pl-4">
        {sources.map((s) => (
          <li key={s.ref}>
            <span className="font-medium text-foreground">{s.ref}</span> {s.source}
            {s.page ? `, p.${s.page}` : ""}
          </li>
        ))}
      </ul>
    </details>
  );
}
