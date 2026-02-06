# opencode-continuity

Local-first context continuity system for OpenCode. Preserves agent state across sessions and compaction events.

## Status

**WIP** - Architecture defined, implementation in progress via TDD.

## Core Idea

Save *decisions and constraints*, not transcripts. Quality over quantity.

When context approaches the model's limit and compaction triggers, critical state (todos, decisions, constraints, failed approaches) is captured in structured snapshots. On session resume, relevant context is injected within a token budget.

## Features (Planned)

- **Pre-compaction snapshots**: Captures structured state before context compacts
- **Quality gates**: Deduplication, staleness decay, size budgets, specificity scoring
- **Token-budgeted injection**: Only injects what fits, prioritized by relevance
- **Local-first**: SQLite + embeddings, zero SaaS required
- **Self-hostable**: No cloud dependency for default operation

## Installation

```bash
# From npm (once published)
bun add opencode-continuity

# Or from source
git clone https://github.com/minzique/opencode-continuity
cd opencode-continuity
bun install
bun run build
```

Add to `~/.config/opencode/opencode.jsonc`:
```json
{
  "plugin": ["opencode-continuity"]
}
```

## Configuration

Create `~/.config/opencode/continuity.json`:
```json
{
  "tokenBudget": 4000,
  "compactionThreshold": 0.75,
  "snapshotCooldownMs": 60000,
  "maxSnapshotAgeDays": 7,
  "maxPatternAgeDays": 90,
  "dedupeThreshold": 0.92,
  "embeddingProvider": "local"
}
```

## Architecture

See [PROMETHEUS.md](./PROMETHEUS.md) for the full execution plan and architecture details.

## Development

```bash
bun install
bun test        # Run tests
bun run build   # Build for distribution
```

## Comparison

| Feature | Supermemory | Honcho | opencode-continuity |
|---------|-------------|--------|---------------------|
| Self-hostable | No | Partial | Yes |
| Pre-compaction snapshot | Post-summary | N/A | Structured pre-compact |
| Quality gates | Similarity | Reasoning tiers | Multi-factor scoring |
| Cost | $2/M tokens | $0.001-$0.50/q | $0 (local) |

## License

MIT
