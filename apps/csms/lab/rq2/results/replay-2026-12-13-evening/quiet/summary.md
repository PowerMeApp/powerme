# RQ2 — Station Suggestion so với nearest compatible station

Nguồn: `seed-20261120/rows.jsonl`, `seed-20261121/rows.jsonl`, `seed-20261122/rows.jsonl`

Delta = baseline − smart (phút; dương = smart nhanh hơn), chỉ trên request không `unavailable` (request thiếu tuyến, kể cả thiếu một phần, tính là unavailable và vẫn nằm trong n). Hoà = |delta| ≤ 1 phút (gồm mọi ca cùng trạm, vì cùng trạm thì delta = 0); thắng > +1, thua < −1. Chỉ số chính: Time until charging starts; chỉ số phụ: Time until charged. Thời gian cả hai bên tính theo trạng thái thật của kịch bản (chờ thật, trạm hỏng → đi vòng), không theo ước lượng của thuật toán gợi ý; khoảng tin cậy Wilson 95 % cho tỉ lệ thắng. Lái xe của cả hai bên theo thời gian tuyến Vietmap đã ghi; chỉ khi thiếu tuyến mới dùng đường thẳng BR-P41.

## quiet — gộp các seed

Request: **1500** · seed: 20261120, 20261121, 20261122 · `unavailable`: 0 (0.0 %) · lái xe theo đường thẳng (thiếu tuyến): 0 · smart thiếu một phần tuyến: 0 (do file ghi: 0) · cùng trạm: 728 · đi vòng: smart 0, baseline 0

| Chỉ số | Bên | n | TB | Trung vị | p90 |
|---|---|---|---|---|---|
| Time until charging starts | smart | 1500 | 5.17 | 4.98 | 8.5 |
| Time until charging starts | baseline | 1500 | 9.88 | 5.43 | 26.32 |
| Time until charging starts | delta | 1500 | 4.71 | 0 | 20.95 |
| Time until charged | smart | 1500 | 23.22 | 23.15 | 28.75 |
| Time until charged | baseline | 1500 | 29.55 | 26.13 | 47.44 |
| Time until charged | delta | 1500 | 6.32 | 0.75 | 22.73 |

| Chỉ số | n | Thắng | Hoà | Thua | Tỉ lệ thắng [Wilson 95 %] |
|---|---|---|---|---|---|
| Time until charging starts | 1500 | 603 | 802 | 95 | 40.2 % [37.7 %, 42.7 %] |
| Time until charged | 1500 | 706 | 791 | 3 | 47.1 % [44.6 %, 49.6 %] |

### quiet — seed 20261120

Request: **500** · seed: 20261120 · `unavailable`: 0 (0.0 %) · lái xe theo đường thẳng (thiếu tuyến): 0 · smart thiếu một phần tuyến: 0 (do file ghi: 0) · cùng trạm: 262 · đi vòng: smart 0, baseline 0

| Chỉ số | Bên | n | TB | Trung vị | p90 |
|---|---|---|---|---|---|
| Time until charging starts | smart | 500 | 5.14 | 5.02 | 8.5 |
| Time until charging starts | baseline | 500 | 9.46 | 5.42 | 24.13 |
| Time until charging starts | delta | 500 | 4.33 | 0 | 20.9 |
| Time until charged | smart | 500 | 23.43 | 23.42 | 29.02 |
| Time until charged | baseline | 500 | 28.97 | 25.62 | 44.74 |
| Time until charged | delta | 500 | 5.54 | 0 | 21.31 |

| Chỉ số | n | Thắng | Hoà | Thua | Tỉ lệ thắng [Wilson 95 %] |
|---|---|---|---|---|---|
| Time until charging starts | 500 | 186 | 290 | 24 | 37.2 % [33.1 %, 41.5 %] |
| Time until charged | 500 | 212 | 287 | 1 | 42.4 % [38.1 %, 46.8 %] |

### quiet — seed 20261121

Request: **500** · seed: 20261121 · `unavailable`: 0 (0.0 %) · lái xe theo đường thẳng (thiếu tuyến): 0 · smart thiếu một phần tuyến: 0 (do file ghi: 0) · cùng trạm: 217 · đi vòng: smart 0, baseline 0

| Chỉ số | Bên | n | TB | Trung vị | p90 |
|---|---|---|---|---|---|
| Time until charging starts | smart | 500 | 5.17 | 4.95 | 8.75 |
| Time until charging starts | baseline | 500 | 10.65 | 5.8 | 31.08 |
| Time until charging starts | delta | 500 | 5.48 | 0 | 24.93 |
| Time until charged | smart | 500 | 22.97 | 22.98 | 28.33 |
| Time until charged | baseline | 500 | 30.31 | 26.51 | 50.59 |
| Time until charged | delta | 500 | 7.34 | 1.6 | 25.97 |

| Chỉ số | n | Thắng | Hoà | Thua | Tỉ lệ thắng [Wilson 95 %] |
|---|---|---|---|---|---|
| Time until charging starts | 500 | 230 | 235 | 35 | 46.0 % [41.7 %, 50.4 %] |
| Time until charged | 500 | 267 | 232 | 1 | 53.4 % [49.0 %, 57.7 %] |

### quiet — seed 20261122

Request: **500** · seed: 20261122 · `unavailable`: 0 (0.0 %) · lái xe theo đường thẳng (thiếu tuyến): 0 · smart thiếu một phần tuyến: 0 (do file ghi: 0) · cùng trạm: 249 · đi vòng: smart 0, baseline 0

| Chỉ số | Bên | n | TB | Trung vị | p90 |
|---|---|---|---|---|---|
| Time until charging starts | smart | 500 | 5.2 | 4.95 | 8.5 |
| Time until charging starts | baseline | 500 | 9.52 | 5.4 | 23.98 |
| Time until charging starts | delta | 500 | 4.31 | 0 | 17.82 |
| Time until charged | smart | 500 | 23.27 | 23.06 | 28.93 |
| Time until charged | baseline | 500 | 29.36 | 26.24 | 46.67 |
| Time until charged | delta | 500 | 6.09 | 0.2 | 21.2 |

| Chỉ số | n | Thắng | Hoà | Thua | Tỉ lệ thắng [Wilson 95 %] |
|---|---|---|---|---|---|
| Time until charging starts | 500 | 187 | 277 | 36 | 37.4 % [33.3 %, 41.7 %] |
| Time until charged | 500 | 227 | 272 | 1 | 45.4 % [41.1 %, 49.8 %] |

