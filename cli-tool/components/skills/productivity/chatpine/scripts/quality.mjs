export function report({ results, requested = results?.length }) {
  if (
    !Array.isArray(results) ||
    !results.length ||
    !Number.isInteger(requested) ||
    requested < results.length
  )
    throw Error("Supply a completed test result or merged batches");
  const metrics = {
    requested,
    executed: results.length,
    unrun: requested - results.length,
    matched: 0,
    missed: 0,
    passed: 0,
    failed: 0,
    errors: 0,
    review: 0,
    handoffs: 0,
  };
  const attention = [];
  results.forEach((r, index) => {
    if (r.route === "handoff") metrics.handoffs++;
    if (r.matched === true) metrics.matched++;
    if (r.matched === false) metrics.missed++;
    const verdict = r.error
      ? "errors"
      : r.verdict === "pass"
        ? "passed"
        : r.verdict === "fail"
          ? "failed"
          : "review";
    metrics[verdict]++;
    if (verdict !== "passed" || r.matched === false)
      attention.push({
        index,
        reason: r.matched === false ? "wrong source" : verdict,
        missing: r.missing,
        forbidden: r.prohibited,
      });
  });
  return {
    local: true,
    metrics,
    attention,
    note: "Phrase checks and retrieval only. Verify factual accuracy independently.",
  };
}
const terms = (s) =>
  new Set(
    s
      .normalize("NFKC")
      .toLowerCase()
      .match(/[a-z0-9]{3,}|[\u3400-\u9fff]/g) || [],
  );
export function suggest({ unmatched, items }) {
  if (!Array.isArray(unmatched) || !Array.isArray(items))
    throw Error("Supply approved question groups and source items");
  return {
    local: true,
    reviewRequired: true,
    suggestions: unmatched.slice(0, 20).map(({ question, count }) => {
      const q = terms(question);
      const ranked = items
        .map((d) => {
          const words = terms(
            [d.title, ...(d.questions || []), d.body].join(" "),
          );
          return { d, hits: [...q].filter((k) => words.has(k)).length };
        })
        .sort((a, b) => b.hits - a.hits);
      const best = ranked[0];
      if (
        !best ||
        best.hits < Math.max(1, Math.ceil(q.size * 0.45)) ||
        best.hits === ranked[1]?.hits ||
        !best.d.source
      )
        return { question, count, needsEvidence: true };
      const { title, body, source, kbId } = best.d;
      return {
        question,
        count,
        candidate: { title, body, source, kbId },
        needsReview: true,
      };
    }),
  };
}
