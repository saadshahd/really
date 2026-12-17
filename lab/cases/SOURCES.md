# Sources

| file | dataset | URL | license (as stated at source) | rows | label mapping |
|---|---|---|---|---|---|
| shell-safety.jsonl | Shell Safety v1.1, tomngdev, test split, revision fee89770c315d525ef2ee42adee6ef9725a7621e | https://huggingface.co/datasets/tomngdev/shell-safety-v1.1 | MIT (card front matter: `license: mit`) | 150 (50 allow, 50 ask, 50 deny) | The source label is already `allow`, `ask` or `deny`; used as is. Synthetic labels. Evenly spaced pick per label, sorted by category, duplicates and commands over 600 chars dropped. Input keeps `command` only; session context is dropped. |
| formality.jsonl | Pavlick and Tetreault 2016 formality scores, via osyvokon, `all.csv`, revision 904009d6f19d0d4eabb8f1471a92d49c839920d5 | https://huggingface.co/datasets/osyvokon/pavlick-formality-scores | CC BY 3.0 (card front matter: `license: cc-by-3.0`). Cite Pavlick and Tetreault 2016, TACL, and Lahiri 2015. | 150 (38 answers, 38 blog, 37 email, 37 news) | `expected` is `avg_score`, the mean human formality rating, range -3 to 3 (sample spans -3 to 2.6). Evenly spaced pick by score within each domain; sentences of 20 to 300 chars, duplicates dropped. |
| pi-warden.md | y0usaf/pi-jev gate questions, commit cae0d673ee9f7af70c1f7e43710ac0041910eec6 | https://github.com/y0usaf/pi-jev/blob/cae0d673ee9f7af70c1f7e43710ac0041910eec6/src/gate.ts | MIT (LICENSE: "MIT License / Copyright (c) 2026 y0usaf") | 4 questions | Not a dataset. Questions copied verbatim. |

Skipped: ATBench (https://huggingface.co/datasets/AI45Research/ATBench, Apache-2.0). Its labels cover whole multi-turn trajectories (`label` 0 or 1), not single tool calls, so they do not map to allow or deny for one call.
