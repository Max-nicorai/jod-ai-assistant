import { isBusy } from "../format";

/** Headline numbers about the book library. */
export default function DocumentStats({ data }) {
  const stats = [
    { label: "Books", value: data.documents.length },
    { label: "Excerpts searched", value: data.totalChunks.toLocaleString() },
    { label: "From class updates", value: data.classUpdates.chunks.toLocaleString() },
    { label: "Being indexed", value: data.documents.filter(isBusy).length },
  ];

  return (
    <dl className="grid grid-cols-2 gap-3 sm:grid-cols-4">
      {stats.map(({ label, value }) => (
        <div key={label} className="rounded-lg bg-card p-4 shadow-[0_2px_6px_rgba(0,0,0,0.1)]">
          <dt className="text-xs text-muted-foreground">{label}</dt>
          <dd className="mt-1 text-2xl font-semibold text-[#1f2937] tabular-nums">{value}</dd>
        </div>
      ))}
    </dl>
  );
}
