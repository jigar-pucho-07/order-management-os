# Workflow complexity

Budget per action path: ≤ 14 steps · ≤ 1 AI call (2 with a code check between) · no nested router · no CODE node > 40 lines · no two CODE nodes in a row. Per flow: ≤ 12 actions.

## Pucho Order OS - DELIVERY — 2 action(s), longest path 8 steps, within budget

| action path | steps | AI calls | router depth | longest CODE |
|---|---:|---:|---:|---:|
| deliver | 8 | 0 | 1 | — |
| unknown action | 4 | 0 | 1 | — |

## Pucho Order OS - SEED_DATA — 3 action(s), longest path 7 steps, within budget

| action path | steps | AI calls | router depth | longest CODE |
|---|---:|---:|---:|---:|
| file_url | 7 | 0 | 1 | — |
| sql | 6 | 0 | 1 | — |
| refused | 4 | 0 | 1 | — |

