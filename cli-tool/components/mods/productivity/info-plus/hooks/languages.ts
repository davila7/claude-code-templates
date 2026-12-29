// Languages by file extension (or whole file name), in colors near GitHub's own, told apart
// where two of those are alike. Prose and data (Markdown, JSON, YAML) are no code, and are
// not counted.
export const LANGUAGES: Record<string, { color: string; files: string }> = {
  JavaScript: { color: '#e3c93a', files: 'js mjs cjs jsx' },
  TypeScript: { color: '#3178c6', files: 'ts mts cts tsx' },
  Python: { color: '#2fa572', files: 'py pyi pyw' },
  HTML: { color: '#e34c26', files: 'html htm' },
  CSS: { color: '#8a5fc7', files: 'css scss sass less' },
  Java: { color: '#b07219', files: 'java' },
  Kotlin: { color: '#a97bff', files: 'kt kts' },
  Swift: { color: '#f05138', files: 'swift' },
  C: { color: '#8c8c8c', files: 'c h' },
  'C++': { color: '#f34b7d', files: 'cpp cc cxx hpp hh hxx' },
  'C#': { color: '#3a9a2c', files: 'cs' },
  Go: { color: '#00add8', files: 'go' },
  Rust: { color: '#dea584', files: 'rs' },
  Ruby: { color: '#c0392b', files: 'rb rake gemfile rakefile' },
  PHP: { color: '#7a86b8', files: 'php' },
  Shell: { color: '#89e051', files: 'sh bash zsh fish' },
  PowerShell: { color: '#2f6fb5', files: 'ps1 psm1' },
  SQL: { color: '#e38c00', files: 'sql' },
  Vue: { color: '#41b883', files: 'vue' },
  Svelte: { color: '#ff3e00', files: 'svelte' },
  Dart: { color: '#00b4ab', files: 'dart' },
  Lua: { color: '#5c6bc0', files: 'lua' },
  Luau: { color: '#00a2ff', files: 'luau' },
  R: { color: '#198ce7', files: 'r' },
  Scala: { color: '#c22d40', files: 'scala sc' },
  Elixir: { color: '#8e6fa8', files: 'ex exs' },
  Haskell: { color: '#7d6fa3', files: 'hs' },
  GDScript: { color: '#478cbf', files: 'gd' },
  Zig: { color: '#ec915c', files: 'zig' },
  Terraform: { color: '#844fba', files: 'tf hcl' },
  Dockerfile: { color: '#4d8ba0', files: 'dockerfile' },
  Makefile: { color: '#5fa04e', files: 'makefile mk' },
}

/** The ones that are a whole file name rather than an extension. */
const NAMES = new Set(['gemfile', 'rakefile', 'dockerfile', 'makefile'])

const LANGUAGE_OF: ReadonlyMap<string, string> = new Map(
  Object.entries(LANGUAGES).flatMap(([name, { files }]) => files.split(' ').map(file => [file, name] as const)),
)

export function languageOf(path: string): string | undefined {
  const file = path.split(/[\\/]/).pop()!.toLowerCase()
  return LANGUAGE_OF.get(file) ?? (file.includes('.') ? LANGUAGE_OF.get(file.split('.').pop()!) : undefined)
}

/** All those files, as patterns for git. */
export const CODE_FILES: readonly string[] = [...LANGUAGE_OF.keys()].flatMap(file => [
  `:(icase)*.${file}`,
  ...(NAMES.has(file) ? [`:(icase,glob)**/${file}`] : []),
])
