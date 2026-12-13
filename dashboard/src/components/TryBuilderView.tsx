import { useEffect, useMemo, useState } from 'react';
import {
  MAX_SKILLS,
  PREBUILT_SKILLS,
  consoleCommand,
  exportCommands,
  parseSkillsParam,
  searchSkills,
  skillsParam,
  webCommand,
  type SkillEntry,
} from '../lib/try-builder';

function CopyBlock({ text, label }: { text: string; label: string }) {
  const [copied, setCopied] = useState(false);
  return (
    <div>
      <pre className="text-[12px] whitespace-pre-wrap break-all bg-[var(--color-surface-2)] rounded-lg p-3 text-[var(--color-text-primary)] font-mono">{text}</pre>
      <button
        className="mt-2 text-[13px] underline text-[var(--color-text-secondary)]"
        onClick={() => {
          navigator.clipboard.writeText(text);
          setCopied(true);
          setTimeout(() => setCopied(false), 1500);
        }}
      >
        {copied ? 'Copied' : label}
      </button>
    </div>
  );
}

export default function TryBuilderView() {
  const [skills, setSkills] = useState<SkillEntry[] | null>(null);
  const [loadError, setLoadError] = useState('');
  const [query, setQuery] = useState('');
  const [picked, setPicked] = useState<string[]>([]);

  useEffect(() => {
    setPicked(parseSkillsParam(new URLSearchParams(window.location.search).get('skills')));
    fetch('/search-index.json')
      .then((r) => (r.ok ? r.json() : Promise.reject(new Error(`HTTP ${r.status}`))))
      .then((all: (SkillEntry & { type: string })[]) => setSkills(all.filter((c) => c.type === 'skill')))
      .catch((e) => setLoadError(`Could not load the catalog (${e.message}).`));
  }, []);

  useEffect(() => {
    const url = new URL(window.location.href);
    if (picked.length) url.searchParams.set('skills', skillsParam(picked));
    else url.searchParams.delete('skills');
    window.history.replaceState(null, '', url.pathname + url.search);
  }, [picked]);

  const byPath = useMemo(() => new Map((skills ?? []).map((s) => [s.path, s])), [skills]);
  const results = useMemo(() => (skills ? searchSkills(skills, query) : []), [skills, query]);
  const full = picked.length >= MAX_SKILLS;
  const add = (path: string) => setPicked((p) => (p.includes(path) || p.length >= MAX_SKILLS ? p : [...p, path]));
  const remove = (path: string) => setPicked((p) => p.filter((x) => x !== path));
  const unknown = skills ? picked.filter((p) => !byPath.has(p)) : [];

  const card = 'rounded-xl border border-[var(--color-border)] bg-[var(--color-surface-1)] p-5';
  const h2 = 'text-[15px] font-medium text-[var(--color-text-primary)]';
  const muted = 'text-[12px] text-[var(--color-text-tertiary)]';

  return (
    <div className="max-w-3xl mx-auto px-4 py-10 flex flex-col gap-5">
      <header>
        <h1 className="text-2xl font-semibold text-[var(--color-text-primary)]">Try skills in the cloud</h1>
        <p className="mt-2 text-[14px] text-[var(--color-text-secondary)]">
          Pick skills from the catalog and run them in a Claude Managed Agents session, without installing anything.
          The session runs on your own Claude Console organization: you sign in on your computer, and nothing about
          your account passes through aitmpl.com.
        </p>
      </header>

      <section className={card}>
        <h2 className={h2}>1. Add skills</h2>
        <input
          value={query}
          onChange={(e) => setQuery(e.target.value)}
          placeholder={skills ? `Search ${skills.length.toLocaleString()} skills` : 'Loading the catalog…'}
          disabled={!skills}
          className="mt-3 w-full bg-[var(--color-surface-2)] border border-[var(--color-border)] rounded-lg px-3 py-2 text-[13px] text-[var(--color-text-primary)] outline-none"
        />
        {loadError && <p className="mt-2 text-[13px] text-red-500">{loadError}</p>}
        {results.length > 0 && (
          <ul className="mt-3 flex flex-col divide-y divide-[var(--color-border)] max-h-80 overflow-y-auto">
            {results.map((s) => {
              const on = picked.includes(s.path);
              return (
                <li key={s.path} className="py-2 flex items-start gap-3">
                  <div className="flex-1 min-w-0">
                    <div className="text-[13px] text-[var(--color-text-primary)]">
                      {s.name} <span className="text-[var(--color-text-tertiary)]">{s.category}</span>
                      {PREBUILT_SKILLS[s.path] && <span className="ml-2 text-[11px] text-[var(--color-text-tertiary)]">Anthropic pre-built</span>}
                    </div>
                    <p className="text-[12px] text-[var(--color-text-secondary)] line-clamp-2">{s.description}</p>
                  </div>
                  <button
                    className="shrink-0 px-3 py-1 rounded-lg text-[12px] border border-[var(--color-border)] text-[var(--color-text-primary)] disabled:opacity-50"
                    disabled={!on && full}
                    onClick={() => (on ? remove(s.path) : add(s.path))}
                  >
                    {on ? 'Remove' : 'Add'}
                  </button>
                </li>
              );
            })}
          </ul>
        )}
        {query.trim() && skills && results.length === 0 && <p className={`mt-3 ${muted}`}>No skill matches every word.</p>}

        <div className="mt-4">
          <div className="text-[12px] text-[var(--color-text-secondary)]">
            Your agent · {picked.length} of {MAX_SKILLS} skills
          </div>
          {picked.length === 0 ? (
            <p className={`mt-1 ${muted}`}>No skills yet. Without skills the agent is a general assistant.</p>
          ) : (
            <div className="mt-2 flex flex-wrap gap-2">
              {picked.map((p) => (
                <span key={p} className="inline-flex items-center gap-2 rounded-full border border-[var(--color-border)] bg-[var(--color-surface-2)] px-3 py-1 text-[12px] text-[var(--color-text-primary)]">
                  <a href={`/component/skills/${p}`} className="hover:underline">{p}</a>
                  <button aria-label={`Remove ${p}`} className="text-[var(--color-text-tertiary)]" onClick={() => remove(p)}>×</button>
                </span>
              ))}
            </div>
          )}
          {unknown.length > 0 && <p className="mt-2 text-[12px] text-red-500">Not in the catalog: {unknown.join(', ')}</p>}
        </div>
      </section>

      {picked.length > 0 && unknown.length === 0 && (
        <>
          <section className={card}>
            <h2 className={h2}>2. Run it and watch the session</h2>
            <p className="mt-2 text-[13px] text-[var(--color-text-secondary)]">
              Opens a page on your computer where you write the task, set a budget and follow the agent's messages,
              tool calls and cost live. Output files are saved next to where you ran it.
            </p>
            <div className="mt-3"><CopyBlock text={webCommand(picked)} label="Copy command" /></div>
            <p className={`mt-3 ${muted}`}>
              Needs a Claude Console organization with API billing: sign in once with <code>ant auth login</code>, or set
              ANTHROPIC_API_KEY. Each run is billed to that organization at list price, up to the budget you set (USD 1 by default).
            </p>
          </section>

          <section className={card}>
            <h2 className={h2}>Or upload them to your Console</h2>
            <p className="mt-2 text-[13px] text-[var(--color-text-secondary)]">
              Uploads the skills to your Claude Console organization in one step, so you can attach them to your own
              agents there. Pre-built Anthropic skills are already in every Console. No session runs, so no tokens or
              session time are billed.
            </p>
            <div className="mt-3"><CopyBlock text={consoleCommand(picked)} label="Copy command" /></div>
            <details className="mt-3">
              <summary className="text-[12px] text-[var(--color-text-secondary)] cursor-pointer">Prefer files you can edit first? Export for ant apply</summary>
              <p className={`mt-2 ${muted}`}>Writes an agent file and the skill folders, then creates them with Anthropic's ant CLI.</p>
              <div className="mt-2"><CopyBlock text={exportCommands(picked)} label="Copy commands" /></div>
            </details>
          </section>
        </>
      )}

      <p className="text-[11px] text-[var(--color-text-tertiary)]">
        Results are ordered by text match only. Skills run with limited network access (package managers only).
        Claude Managed Agents is a beta Anthropic API; aitmpl.com is not affiliated with Anthropic.
      </p>
    </div>
  );
}
