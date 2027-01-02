import type { NewPrompt } from './library'

/** Prompts to begin with, added only when the person presses the button. */
export const STARTERS: readonly NewPrompt[] = [
  {
    name: 'plan-first',
    description: 'Think it through and agree on a plan before any code',
    tags: ['planning'],
    text: `I want to {{goal: what you want to build or change}}.

Before you change anything:
1. Read the code this touches and tell me how it works today.
2. Ask me about anything that is unclear and would change the plan.
3. Propose a short plan: the files you would change, what could break, and how we will know it works.

Wait for my go-ahead before you write code.`,
  },
  {
    name: 'review-changes',
    description: 'Careful review of the work on this branch',
    tags: ['review'],
    text: `Review the uncommitted and committed changes on the branch {{branch}} against the main branch.

Look hardest at {{focus=bugs, missing edge cases and anything that could lose data}}.

For each problem give the file and line, what goes wrong and when, and the smallest fix. List the worst first. Leave out style remarks unless they hide a bug, and say so plainly if you find nothing.`,
  },
  {
    name: 'fix-bug',
    description: 'Find the cause, prove it, then fix it',
    tags: ['debugging'],
    text: `This is going wrong: {{problem: what happens, and what should happen}}

Find the actual cause before you change anything. Reproduce it first, with a failing test if you can, and tell me what the cause is. Then make the smallest fix that solves it, and run the tests to show it works.`,
  },
  {
    name: 'write-tests',
    description: 'Tests for one part of the code',
    tags: ['testing'],
    text: `Write tests for {{target: a file, function or feature}}.

Follow the style and tools of the tests already in this project. Cover the normal case, the edge cases and the ways it can fail. Run them, and if one uncovers a bug, tell me instead of changing the test to pass.`,
  },
  {
    name: 'explain',
    description: 'Explain some code or an answer',
    tags: ['learning'],
    text: `Explain this {{level:in plain words|in depth, with the trade-offs|as a step-by-step walkthrough}}:

{{selection}}`,
  },
  {
    name: 'sharpen-prompt',
    description: 'Turn the draft in the prompt box into a clearer one',
    tags: ['prompts'],
    text: `Rewrite this prompt so that it is clear and complete. Keep what I meant, add what a reader would have to guess, and list your assumptions under it. Don't do the task yet.

{{draft}}`,
  },
]
