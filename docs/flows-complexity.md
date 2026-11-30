# Workflow complexity

Budget per action path: ≤ 14 steps · ≤ 1 AI call (2 with a code check between) · no nested router · no CODE node > 40 lines · no two CODE nodes in a row. Per flow: ≤ 12 actions.

## CALL_RESULT — 6 action(s), longest path 14 steps, within budget

| action path | steps | AI calls | router depth | longest CODE |
|---|---:|---:|---:|---:|
| unauthorised (401) | 8 | 0 | 1 | — |
| invalid body | 8 | 0 | 1 | — |
| stale (order past New / Calling) | 10 | 0 | 1 | — |
| valid › confirmed | 14 | 0 | 1 | — |
| valid › not confirmed | 14 | 0 | 1 | — |
| valid › order not updated | 11 | 0 | 1 | — |

## Pucho Order OS - DELIVERY — 3 action(s), longest path 8 steps, within budget

| action path | steps | AI calls | router depth | longest CODE |
|---|---:|---:|---:|---:|
| deliver | 8 | 0 | 1 | — |
| ready | 6 | 0 | 1 | — |
| unknown action | 4 | 0 | 1 | — |

## ORDER_INTAKE — 5 action(s), longest path 14 steps, within budget

| action path | steps | AI calls | router depth | longest CODE |
|---|---:|---:|---:|---:|
| unauthorised (401) | 7 | 0 | 1 | — |
| invalid order (400) | 7 | 0 | 1 | — |
| logged | 14 | 0 | 1 | — |
| duplicate (409) | 7 | 0 | 1 | — |
| refused | 8 | 0 | 1 | — |

## Pucho Order OS - SEED_DATA — 3 action(s), longest path 7 steps, within budget

| action path | steps | AI calls | router depth | longest CODE |
|---|---:|---:|---:|---:|
| file_url | 7 | 0 | 1 | — |
| sql | 6 | 0 | 1 | — |
| refused | 4 | 0 | 1 | — |

