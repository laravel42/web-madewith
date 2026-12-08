// A small SEO score ring for table rows (Projects and Articles lists), matching the
// editor's SEO score card: green from 80, amber from 60, red below. Styles: .dv-seo-mini
// in src/styles/admin-kit.css.
export function seoRing(score: number | null | undefined): string {
  if (score === null || score === undefined) return `<span class="dt-muted" title="Not scored yet">—</span>`;
  const tone = score >= 80 ? "var(--success, #22c55e)" : score >= 60 ? "var(--warning, #f59e0b)" : "var(--destructive)";
  return `<span class="dv-seo-mini" style="--p:${score};--c:${tone}" role="img" aria-label="SEO score ${score} out of 100" title="SEO score ${score}/100"><span>${score}</span></span>`;
}
