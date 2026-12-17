# RQ2 — Station Suggestion so với nearest compatible station

Nguồn: `seed-20261120/rows.jsonl`, `seed-20261121/rows.jsonl`, `seed-20261122/rows.jsonl`

Delta = baseline − smart (phút; dương = smart nhanh hơn), chỉ trên request không `unavailable` (request thiếu tuyến, kể cả thiếu một phần, tính là unavailable và vẫn nằm trong n). Hoà = |delta| ≤ 1 phút (gồm mọi ca cùng trạm, vì cùng trạm thì delta = 0); thắng > +1, thua < −1. Chỉ số chính: Time until charging starts; chỉ số phụ: Time until charged. Thời gian cả hai bên tính theo trạng thái thật của kịch bản (chờ thật, trạm hỏng → đi vòng), không theo ước lượng của thuật toán gợi ý; khoảng tin cậy Wilson 95 % cho tỉ lệ thắng. Lái xe của cả hai bên theo thời gian tuyến Vietmap đã ghi; chỉ khi thiếu tuyến mới dùng đường thẳng BR-P41.

## quiet — gộp các seed

Request: **1500** · seed: 20261120, 20261121, 20261122 · `unavailable`: 0 (0.0 %) · lái xe theo đường thẳng (thiếu tuyến): 0 · smart thiếu một phần tuyến: 0 (do file ghi: 0) · cùng trạm: 746 · đi vòng: smart 0, baseline 0

| Chỉ số | Bên | n | TB | Trung vị | p90 |
|---|---|---|---|---|---|
| Time until charging starts | smart | 1500 | 5.35 | 5.13 | 9.25 |
| Time until charging starts | baseline | 1500 | 10 | 5.78 | 26.32 |
| Time until charging starts | delta | 1500 | 4.65 | 0 | 20.47 |
| Time until charged | smart | 1500 | 23.41 | 23.38 | 29.2 |
| Time until charged | baseline | 1500 | 29.68 | 26.3 | 47.46 |
| Time until charged | delta | 1500 | 6.27 | 0.39 | 22.61 |

| Chỉ số | n | Thắng | Hoà | Thua | Tỉ lệ thắng [Wilson 95 %] |
|---|---|---|---|---|---|
| Time until charging starts | 1500 | 602 | 826 | 72 | 40.1 % [37.7 %, 42.6 %] |
| Time until charged | 1500 | 704 | 793 | 3 | 46.9 % [44.4 %, 49.5 %] |

### quiet — seed 20261120

Request: **500** · seed: 20261120 · `unavailable`: 0 (0.0 %) · lái xe theo đường thẳng (thiếu tuyến): 0 · smart thiếu một phần tuyến: 0 (do file ghi: 0) · cùng trạm: 269 · đi vòng: smart 0, baseline 0

| Chỉ số | Bên | n | TB | Trung vị | p90 |
|---|---|---|---|---|---|
| Time until charging starts | smart | 500 | 5.32 | 5.1 | 9.25 |
| Time until charging starts | baseline | 500 | 9.59 | 5.53 | 24.15 |
| Time until charging starts | delta | 500 | 4.27 | 0 | 20.47 |
| Time until charged | smart | 500 | 23.61 | 23.49 | 29.46 |
| Time until charged | baseline | 500 | 29.1 | 25.89 | 44.95 |
| Time until charged | delta | 500 | 5.49 | 0 | 21.2 |

| Chỉ số | n | Thắng | Hoà | Thua | Tỉ lệ thắng [Wilson 95 %] |
|---|---|---|---|---|---|
| Time until charging starts | 500 | 185 | 298 | 17 | 37.0 % [32.9 %, 41.3 %] |
| Time until charged | 500 | 211 | 288 | 1 | 42.2 % [37.9 %, 46.6 %] |

### quiet — seed 20261121

Request: **500** · seed: 20261121 · `unavailable`: 0 (0.0 %) · lái xe theo đường thẳng (thiếu tuyến): 0 · smart thiếu một phần tuyến: 0 (do file ghi: 0) · cùng trạm: 222 · đi vòng: smart 0, baseline 0

| Chỉ số | Bên | n | TB | Trung vị | p90 |
|---|---|---|---|---|---|
| Time until charging starts | smart | 500 | 5.36 | 5.13 | 9.6 |
| Time until charging starts | baseline | 500 | 10.79 | 5.83 | 31.3 |
| Time until charging starts | delta | 500 | 5.43 | 0 | 24.68 |
| Time until charged | smart | 500 | 23.16 | 23.15 | 28.71 |
| Time until charged | baseline | 500 | 30.45 | 26.7 | 50.63 |
| Time until charged | delta | 500 | 7.29 | 1.6 | 25.96 |

| Chỉ số | n | Thắng | Hoà | Thua | Tỉ lệ thắng [Wilson 95 %] |
|---|---|---|---|---|---|
| Time until charging starts | 500 | 230 | 242 | 28 | 46.0 % [41.7 %, 50.4 %] |
| Time until charged | 500 | 266 | 233 | 1 | 53.2 % [48.8 %, 57.5 %] |

### quiet — seed 20261122

Request: **500** · seed: 20261122 · `unavailable`: 0 (0.0 %) · lái xe theo đường thẳng (thiếu tuyến): 0 · smart thiếu một phần tuyến: 0 (do file ghi: 0) · cùng trạm: 255 · đi vòng: smart 0, baseline 0

| Chỉ số | Bên | n | TB | Trung vị | p90 |
|---|---|---|---|---|---|
| Time until charging starts | smart | 500 | 5.38 | 5.02 | 9.25 |
| Time until charging starts | baseline | 500 | 9.63 | 5.53 | 24.13 |
| Time until charging starts | delta | 500 | 4.26 | 0 | 17.3 |
| Time until charged | smart | 500 | 23.45 | 23.24 | 29.23 |
| Time until charged | baseline | 500 | 29.48 | 26.3 | 46.85 |
| Time until charged | delta | 500 | 6.03 | 0 | 20.78 |

| Chỉ số | n | Thắng | Hoà | Thua | Tỉ lệ thắng [Wilson 95 %] |
|---|---|---|---|---|---|
| Time until charging starts | 500 | 187 | 286 | 27 | 37.4 % [33.3 %, 41.7 %] |
| Time until charged | 500 | 227 | 272 | 1 | 45.4 % [41.1 %, 49.8 %] |

