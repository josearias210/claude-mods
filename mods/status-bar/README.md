# status-bar

A footer bar for Claude Code that keeps the essentials in view:

- **Model** in use
- **Effort** level
- **Cache countdown** until the prompt cache expires
- **Context left** in the current window
- **Quota** used in the 5-hour and 7-day windows, with time to reset; hidden when the account reports no limits
- **Session spend**: tokens used this session (subagents included) and the estimated cost in USD, as `/cost` totals it; an estimate, not the bill
- **Compaction threshold**: context used against the auto-compaction limit (`⇲ 210k/400k`), red once within 50k of it
- **Near-limit warning**: a dialog when the context comes within 50k of the threshold (350k for a 400k limit), offering to keep going or compact now
- **Ask before compacting**: auto-compaction asks first; answering no keeps the conversation as it is

## Install

```
/plugin install status-bar --marketplace josearias210/claude-mods
```
