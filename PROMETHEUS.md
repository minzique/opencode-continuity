# Context Continuity System for OpenCode

## Overview

A local-first, self-hostable context management system that preserves critical agent state across sessions and compaction events. Built as an OpenCode plugin using TDD.

**Core Principle**: Save *decisions and constraints*, not transcripts. Quality over quantity.

---

## Architecture

```
┌─────────────────────────────────────────────────────────────┐
│                    OpenCode Plugin Hooks                     │
├──────────────┬──────────────┬──────────────┬────────────────┤
│ chat.message │    event     │ session.     │ chat.messages  │
│ (inject ctx) │ (monitor)    │ compacting   │ .transform     │
└──────┬───────┴──────┬───────┴──────┬───────┴───────┬────────┘
       │              │              │               │
       ▼              ▼              ▼               ▼
┌─────────────────────────────────────────────────────────────┐
│                   Context Continuity Core                    │
├─────────────────┬─────────────────┬─────────────────────────┤
│ Snapshot Engine │ Quality Scorer  │ Context Assembler       │
│ (pre-compact)   │ (what to keep)  │ (what to inject)        │
└────────┬────────┴────────┬────────┴────────┬────────────────┘
         │                 │                 │
         ▼                 ▼                 ▼
┌─────────────────────────────────────────────────────────────┐
│                    Local Memory Store                        │
│  SQLite + sqlite-vec (embeddings) + JSON (structured state)  │
└─────────────────────────────────────────────────────────────┘
```

---

## Memory Types (Tiered)

| Tier | Name | TTL | Content | Storage |
|------|------|-----|---------|---------|
| 1 | Working State | Session | Todos, in-flight tasks, exploration results | JSON in memory |
| 2 | Continuity Snapshots | 7 days | Pre-compaction structured state | SQLite |
| 3 | Learned Patterns | Permanent | User preferences, project conventions, verified decisions | SQLite + embeddings |

---

## Quality Gates (Anti-Junk)

Each memory candidate is scored before storage:

| Gate | Check | Action if Fail |
|------|-------|----------------|
| Deduplication | Cosine similarity > 0.92 with existing | Merge or skip |
| Staleness | Referenced in last N sessions? | Decay score |
| Confidence | Explicit user confirmation or repeated pattern? | Lower weight |
| Size Budget | Total context pack < token limit | Prune lowest scores |
| Specificity | Generic advice vs project-specific? | Prefer specific |

---

## Execution Plan

### Phase 1: Project Bootstrap (1 task)

#### Task 1.1: Initialize Repository
- Create repo at `~/Developer/opencode-continuity`
- Initialize with package.json, tsconfig, vitest config
- Set up directory structure:
  ```
  src/
    index.ts          # Plugin entry
    store/            # Memory storage
    snapshot/         # Pre-compaction capture
    scorer/           # Quality scoring
    assembler/        # Context pack building
    hooks/            # OpenCode hook handlers
  tests/
    store/
    snapshot/
    scorer/
    assembler/
  ```
- Add dependencies: `@opencode-ai/plugin`, `better-sqlite3`, `sqlite-vec`
- Push to GitHub: `minzi-ai/opencode-continuity` (or user's preferred org)

**Acceptance**: `bun install` succeeds, `bun test` runs (0 tests initially)

---

### Phase 2: Memory Store (TDD) (3 tasks)

#### Task 2.1: Snapshot Storage Schema
- **Test first**: Write tests for:
  - `saveSnapshot(sessionId, snapshot)` stores structured state
  - `getSnapshot(sessionId)` retrieves latest
  - `listSnapshots(projectId, limit)` returns recent
  - Snapshot includes: `todos`, `decisions`, `constraints`, `exploredFiles`, `failedApproaches`
- **Implement**: SQLite table with JSON column for flexible schema
- **Verify**: All tests pass

#### Task 2.2: Pattern Storage with Embeddings
- **Test first**: Write tests for:
  - `savePattern(content, embedding, metadata)` stores with vector
  - `searchPatterns(queryEmbedding, limit, threshold)` returns ranked matches
  - `deletePattern(id)` removes
  - Deduplication check on save (cosine > 0.92 = merge)
- **Implement**: sqlite-vec for vector column, embedding generation via local model or API
- **Verify**: All tests pass, including similarity threshold behavior

#### Task 2.3: Memory Lifecycle Management
- **Test first**: Write tests for:
  - `decayScores(sessionId)` reduces scores for unreferenced memories
  - `pruneStale(maxAgeDays)` removes old low-score entries
  - `getStorageStats()` returns counts and sizes
- **Implement**: Decay factor per retrieval miss, cleanup job
- **Verify**: All tests pass

---

### Phase 3: Snapshot Engine (TDD) (2 tasks)

#### Task 3.1: State Extractor
- **Test first**: Write tests for:
  - `extractTodos(sessionMessages)` parses todo tool calls
  - `extractDecisions(sessionMessages)` finds explicit decisions/choices
  - `extractConstraints(sessionMessages)` finds "must not", "never", "always" patterns
  - `extractFailedApproaches(sessionMessages)` finds error-then-abandon patterns
- **Implement**: Message parsing with pattern matching, tool call inspection
- **Verify**: All tests pass with sample message fixtures

#### Task 3.2: Pre-Compaction Snapshot Builder
- **Test first**: Write tests for:
  - `buildSnapshot(sessionId, messages, tokenUsage)` creates complete snapshot
  - Snapshot is serializable JSON
  - Snapshot size stays under budget (configurable, default 2000 tokens)
  - Prioritization: constraints > todos > decisions > explored files
- **Implement**: Combine extractors, apply size budget with priority ordering
- **Verify**: All tests pass, snapshot fits token budget

---

### Phase 4: Quality Scorer (TDD) (2 tasks)

#### Task 4.1: Memory Scoring Algorithm
- **Test first**: Write tests for:
  - `scoreMemory(memory, context)` returns 0-1 score
  - Factors: recency, retrieval count, explicit confirmation, specificity
  - Score decay over time without retrieval
  - Boost for user-confirmed patterns
- **Implement**: Weighted scoring formula
- **Verify**: All tests pass

#### Task 4.2: Deduplication and Merge
- **Test first**: Write tests for:
  - `isDuplicate(newMemory, existingMemories, threshold)` detects near-duplicates
  - `mergeMemories(existing, new)` combines without losing info
  - Merge preserves higher confidence, newer timestamp
- **Implement**: Cosine similarity check, merge strategy
- **Verify**: All tests pass

---

### Phase 5: Context Assembler (TDD) (2 tasks)

#### Task 5.1: Context Pack Builder
- **Test first**: Write tests for:
  - `buildContextPack(projectId, query, tokenBudget)` returns ranked context
  - Pack includes: relevant patterns, recent snapshot, active constraints
  - Total size respects token budget
  - Items sorted by relevance score
- **Implement**: Retrieve, score, rank, truncate to budget
- **Verify**: All tests pass

#### Task 5.2: Context Formatter
- **Test first**: Write tests for:
  - `formatForInjection(contextPack)` produces clean markdown
  - Format is parseable by agent
  - Sections: Constraints, Active Tasks, Relevant Patterns, Recent Decisions
  - Private content stripped
- **Implement**: Markdown templating
- **Verify**: All tests pass

---

### Phase 6: OpenCode Hooks Integration (3 tasks)

#### Task 6.1: Context Injection Hook
- **Test first**: Write tests for:
  - `chat.message` hook injects context on first message of session
  - Context pack respects configured token budget
  - No injection if context pack is empty
  - Injection is prepended as synthetic part
- **Implement**: Hook registration, session tracking, injection logic
- **Verify**: All tests pass

#### Task 6.2: Compaction Monitoring Hook
- **Test first**: Write tests for:
  - `event` hook monitors `message.updated` for token usage
  - Triggers snapshot at configurable threshold (default 0.75)
  - Cooldown prevents repeated snapshots (default 60s)
  - Snapshot saved before compaction proceeds
- **Implement**: Token ratio calculation, threshold check, snapshot trigger
- **Verify**: All tests pass

#### Task 6.3: Session Compacting Hook
- **Test first**: Write tests for:
  - `experimental.session.compacting` hook injects preservation context
  - Preservation context includes active constraints and unfinished todos
  - Format guides summarizer to preserve critical state
- **Implement**: Hook registration, context injection
- **Verify**: All tests pass

---

### Phase 7: Configuration and CLI (2 tasks)

#### Task 7.1: Configuration Schema
- **Test first**: Write tests for:
  - Config loads from `~/.config/opencode/continuity.json`
  - Defaults applied for missing values
  - Validation rejects invalid configs
- **Implement**: Zod schema, file loading, defaults
- **Verify**: All tests pass

```typescript
interface ContinuityConfig {
  tokenBudget: number;           // default: 4000
  compactionThreshold: number;   // default: 0.75
  snapshotCooldownMs: number;    // default: 60000
  maxSnapshotAgeDays: number;    // default: 7
  maxPatternAgeDays: number;     // default: 90
  dedupeThreshold: number;       // default: 0.92
  embeddingProvider: 'local' | 'openai' | 'ollama';  // default: 'local'
}
```

#### Task 7.2: CLI Commands
- Implement slash commands:
  - `/continuity-status` — show storage stats, recent snapshots
  - `/continuity-search <query>` — search patterns
  - `/continuity-forget <id>` — delete specific memory
  - `/continuity-prune` — manual cleanup of stale entries
- **Verify**: Commands execute correctly in OpenCode

---

### Phase 8: Integration and Polish (2 tasks)

#### Task 8.1: End-to-End Integration Test
- Test full flow:
  1. New session starts, context injected from prior patterns
  2. Work happens, todos created
  3. Context approaches threshold, snapshot triggered
  4. Compaction happens with preservation context
  5. New session resumes with continuity
- **Verify**: Manual test in real OpenCode session

#### Task 8.2: Documentation and Release
- Write README with:
  - Installation instructions
  - Configuration options
  - How it works
  - Comparison to Supermemory/Honcho
- Create GitHub release
- **Verify**: Fresh install works following README

---

## Task Summary

| Phase | Tasks | Focus |
|-------|-------|-------|
| 1 | 1 | Bootstrap |
| 2 | 3 | Memory Store (TDD) |
| 3 | 2 | Snapshot Engine (TDD) |
| 4 | 2 | Quality Scorer (TDD) |
| 5 | 2 | Context Assembler (TDD) |
| 6 | 3 | Hooks Integration (TDD) |
| 7 | 2 | Config + CLI |
| 8 | 2 | Integration + Docs |
| **Total** | **17** | |

---

## Key Differentiators from Existing Solutions

| Feature | Supermemory | Honcho | This System |
|---------|-------------|--------|-------------|
| Self-hostable | No (SaaS) | Partial | Yes (fully local) |
| Pre-compaction snapshot | Post-summary only | N/A | Structured pre-compact |
| Quality gates | Similarity threshold | Reasoning tiers | Multi-factor scoring |
| Token budget | Fixed | Configurable | Configurable + priority |
| Junk prevention | LLM filtering | Reasoning | Dedup + decay + prune |
| OpenCode native | Yes | Plugin | Yes |
| Cost | $2/M tokens | $0.001-$0.50/query | $0 (local) |

---

## Success Criteria

1. Agent can resume work after compaction with critical context preserved
2. Context injection stays under token budget
3. No duplicate or stale memories accumulate
4. All core logic has test coverage
5. Works with Oh-My-OpenCode (disable conflicting hooks if needed)
6. Zero SaaS dependency for default operation
