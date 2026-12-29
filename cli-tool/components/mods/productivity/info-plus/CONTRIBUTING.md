# Contributing

**Something isn't working, or you have an idea?** [Open an issue](https://github.com/Liminality-Visions/Info-Plus-for-Claude/issues). For a security problem, see [SECURITY.md](SECURITY.md).

**Want to change the code?** For anything big, open an issue first, so that you don't do work that won't be used.

1. Clone the repository and run it with `claude --plugin-dir .`
2. Make the change. Which file does what is under [Development](README.md#development).
3. Add a test in `tests/`, and run both checks:

   ```bash
   claude plugin validate . --profile directory
   ```

   ```bash
   claude plugin test .
   ```

4. Open a pull request that says what changes for the person using it.

It has to keep working on the oldest Claude Code version named in `.claude-plugin/plugin.json`, in the desktop app and in a terminal.

## Releasing a new version

For maintainers. Nobody gets a new version until its number goes up, and every copy updates on its own.

1. Raise `version` in `.claude-plugin/plugin.json`, and say what changed at the top of `CHANGELOG.md`.
2. Bring the README and `assets/pane.png` up to date.
3. Run both checks above, and put it on `main`.
4. Publish a release on GitHub with the tag `v` and the version, such as `v0.8.0`.
5. Update your own copies: **Check for updates** on [claude.ai/customize/plugins](https://claude.ai/customize/plugins) for cloud chats, and [the setup message](README.md#on-your-computer) in a **Local** chat for each computer.
6. Start a new cloud chat and a new Local chat. In both, **Usage & Code → Show details** ends with the new version, and what you changed works.
