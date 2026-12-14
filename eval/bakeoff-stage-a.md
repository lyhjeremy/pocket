# Model comparison, stage A (2026-12-14)

Stage A is the small first pass from `specs/ai-and-evals.md`: the seed sets only, run through the local Worker against live Workers AI. Its job is to choose a model for each slot before the larger frozen sets exist. Stage B repeats the comparison on the frozen sets.

## What changed before the run

The spec named Qwen3-30B-A3B as the default and Llama 3.1 8B as a candidate. Neither is in the Workers AI catalog any more (checked with `wrangler ai models list` on 2026-12-14). The candidates became the five text models in the catalog that cost less per call than a flagship model:

- `@cf/zai-org/glm-4.7-flash`
- `@cf/google/gemma-4-26b-a4b-it`
- `@cf/qwen/qwen3.8-27b`
- `@cf/meta/llama-3.3-70b-instruct-fp8-fast`
- `@cf/mistralai/mistral-small-3.1-24b-instruct`

Gemma 4 thinks by default. Its first test call spent 550 output tokens and 19 seconds to name one merchant. With `enable_thinking: false` the same call took 31 tokens and 1.2 seconds, so the run uses thinking off for Gemma, GLM and Qwen.

## Sets

T1 is 30 trip sentences (`seeds/sentences-30.jsonl`). T2 is 3 receipt photos read by PaddleOCR. T3 is 9 merchant descriptors. T4 is 8 documents answered in English, Traditional Chinese and Simplified Chinese (24 answers). To save the daily allowance, the three costlier models ran a smaller share, noted in the table.

## Results

| Model | T1 strict | T1 repeat | T2 | T3 | T4 scam | T4 amount | T4 date | Neurons | p50 | p95 |
|---|---|---|---|---|---|---|---|---|---|---|
| Gemma 4 26B A4B | 28/30 | 29/30 | 3/3 | 9/9 | 23/24 | 23/24 | 23/24 | 877 | 3.6 s | 12.3 s |
| GLM-4.7-Flash | 21/30 | 26/30 | 3/3 | 9/9 | 24/24 | 21/24 | 21/24 | 756 | 2.3 s | 14.3 s |
| Mistral Small 3.1 | 22/30 | not run | 3/3 | not run | not run | not run | not run | 690 | 2.1 s | 2.7 s |
| Llama 3.3 70B | 1/30 | not run | 2/3 | not run | 0/8 | 0/8 | 0/8 | 901 | 2.2 s | 4.2 s |
| Qwen 3.8 27B | 7/15 | not run | 0/3 | not run | 4/4 | 4/4 | 4/4 | 985 | 8.7 s | 80.8 s |

T1 strict means payer, amount, currency and split all match the answer key. The pass bar in the spec is 90%. Neurons are for each model's whole run, so the rows with fewer items are not directly comparable; per call, Gemma and GLM are the cheapest.

## Decision

Gemma 4 26B A4B takes all three slots (`MODEL_PARSE`, `MODEL_NAME`, `MODEL_EXPLAIN` in `worker/wrangler.toml`).

- It is the only model above the stage A bar of 90% on T1 (28 of 30, 93%). The launch bar is 95%, counting an item as right when the doubtful field is marked unsure; with the dollar check below, sentence 4 is now marked, which would make 29 of 30 on these seeds. Stage B measures this on the frozen set.
- On T4 it missed one answer of 24: document 8 in Traditional Chinese failed validation twice. The T4 output cap went from 900 to 1,200 tokens, since Chinese answers use more tokens.
- GLM was the runner-up. It misread exclusions ("everyone except Ben") three times and got per-person multiplication wrong three times. It is cheaper per call, so it is the first model to try if Gemma's cost turns out higher than planned.
- Llama 3.3 failed on format: it left the payer blank when the sentence said "I", and its T4 answers failed validation. Fixing that would mean a separate prompt for one model that costs about three times as much as Gemma, so it was dropped.
- Qwen 3.8 was slow (p95 81 s) and failed every receipt.

## Gemma's two T1 misses

1. Sentence 4, "$640" in a Tokyo trip, was read as 640 yen. A code check now marks the currency as unsure whenever the sentence has "$" and the model returns a currency that is not a dollar currency (`dollarMismatch` in `shared/src/draft.ts`, with a test). The person then sees the currency field highlighted on the review screen.
2. Sentence 22 gave Jamie two shares where the answer key has one. The sentence is ambiguous enough that a person may read it either way; the review screen shows the split before anything is saved.

## Raw results

`eval/results/bakeoff-stage-a-2026-12-14.json` has every answer, the model's raw output and the score for each item.
