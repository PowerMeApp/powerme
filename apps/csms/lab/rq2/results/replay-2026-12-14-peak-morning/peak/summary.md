# RQ2 — Station Suggestion so với nearest compatible station

Nguồn: `seed-20261120/rows.jsonl`, `seed-20261121/rows.jsonl`, `seed-20261122/rows.jsonl`

Delta = baseline − smart (phút; dương = smart nhanh hơn), chỉ trên request không `unavailable` (request thiếu tuyến, kể cả thiếu một phần, tính là unavailable và vẫn nằm trong n). Hoà = |delta| ≤ 1 phút (gồm mọi ca cùng trạm, vì cùng trạm thì delta = 0); thắng > +1, thua < −1. Chỉ số chính: Time until charging starts; chỉ số phụ: Time until charged. Thời gian cả hai bên tính theo trạng thái thật của kịch bản (chờ thật, trạm hỏng → đi vòng), không theo ước lượng của thuật toán gợi ý; khoảng tin cậy Wilson 95 % cho tỉ lệ thắng. Lái xe của cả hai bên theo thời gian tuyến Vietmap đã ghi; chỉ khi thiếu tuyến mới dùng đường thẳng BR-P41.

## peak — gộp các seed

Request: **1500** · seed: 20261120, 20261121, 20261122 · `unavailable`: 0 (0.0 %) · lái xe theo đường thẳng (thiếu tuyến): 0 · smart thiếu một phần tuyến: 0 (do file ghi: 0) · cùng trạm: 430 · đi vòng: smart 0, baseline 0

| Chỉ số | Bên | n | TB | Trung vị | p90 |
|---|---|---|---|---|---|
| Time until charging starts | smart | 1500 | 8.5 | 7.47 | 13.58 |
| Time until charging starts | baseline | 1500 | 25.48 | 18.83 | 57.33 |
| Time until charging starts | delta | 1500 | 16.98 | 8.34 | 48.78 |
| Time until charged | smart | 1500 | 27.16 | 26.02 | 34.61 |
| Time until charged | baseline | 1500 | 45.15 | 39.82 | 76.4 |
| Time until charged | delta | 1500 | 17.99 | 10.54 | 49.46 |

| Chỉ số | n | Thắng | Hoà | Thua | Tỉ lệ thắng [Wilson 95 %] |
|---|---|---|---|---|---|
| Time until charging starts | 1500 | 953 | 481 | 66 | 63.5 % [61.1 %, 65.9 %] |
| Time until charged | 1500 | 999 | 472 | 29 | 66.6 % [64.2 %, 68.9 %] |

### peak — seed 20261120

Request: **500** · seed: 20261120 · `unavailable`: 0 (0.0 %) · lái xe theo đường thẳng (thiếu tuyến): 0 · smart thiếu một phần tuyến: 0 (do file ghi: 0) · cùng trạm: 159 · đi vòng: smart 0, baseline 0

| Chỉ số | Bên | n | TB | Trung vị | p90 |
|---|---|---|---|---|---|
| Time until charging starts | smart | 500 | 8.62 | 7.6 | 13.32 |
| Time until charging starts | baseline | 500 | 24.38 | 17.39 | 56.47 |
| Time until charging starts | delta | 500 | 15.76 | 7.34 | 47.1 |
| Time until charged | smart | 500 | 27.3 | 26.2 | 34.28 |
| Time until charged | baseline | 500 | 43.89 | 37.54 | 75.31 |
| Time until charged | delta | 500 | 16.6 | 8.4 | 47.45 |

| Chỉ số | n | Thắng | Hoà | Thua | Tỉ lệ thắng [Wilson 95 %] |
|---|---|---|---|---|---|
| Time until charging starts | 500 | 304 | 177 | 19 | 60.8 % [56.5 %, 65.0 %] |
| Time until charged | 500 | 318 | 174 | 8 | 63.6 % [59.3 %, 67.7 %] |

### peak — seed 20261121

Request: **500** · seed: 20261121 · `unavailable`: 0 (0.0 %) · lái xe theo đường thẳng (thiếu tuyến): 0 · smart thiếu một phần tuyến: 0 (do file ghi: 0) · cùng trạm: 131 · đi vòng: smart 0, baseline 0

| Chỉ số | Bên | n | TB | Trung vị | p90 |
|---|---|---|---|---|---|
| Time until charging starts | smart | 500 | 8.4 | 7.28 | 13.88 |
| Time until charging starts | baseline | 500 | 26.25 | 19.47 | 58.43 |
| Time until charging starts | delta | 500 | 17.85 | 10.13 | 49.53 |
| Time until charged | smart | 500 | 26.96 | 25.74 | 34.65 |
| Time until charged | baseline | 500 | 45.91 | 40.65 | 77.09 |
| Time until charged | delta | 500 | 18.95 | 12.35 | 49.53 |

| Chỉ số | n | Thắng | Hoà | Thua | Tỉ lệ thắng [Wilson 95 %] |
|---|---|---|---|---|---|
| Time until charging starts | 500 | 328 | 151 | 21 | 65.6 % [61.3 %, 69.6 %] |
| Time until charged | 500 | 346 | 149 | 5 | 69.2 % [65.0 %, 73.1 %] |

### peak — seed 20261122

Request: **500** · seed: 20261122 · `unavailable`: 0 (0.0 %) · lái xe theo đường thẳng (thiếu tuyến): 0 · smart thiếu một phần tuyến: 0 (do file ghi: 0) · cùng trạm: 140 · đi vòng: smart 0, baseline 0

| Chỉ số | Bên | n | TB | Trung vị | p90 |
|---|---|---|---|---|---|
| Time until charging starts | smart | 500 | 8.48 | 7.48 | 13.98 |
| Time until charging starts | baseline | 500 | 25.81 | 19.97 | 57.37 |
| Time until charging starts | delta | 500 | 17.33 | 8.23 | 48.65 |
| Time until charged | smart | 500 | 27.22 | 26.27 | 34.72 |
| Time until charged | baseline | 500 | 45.65 | 42.26 | 77.09 |
| Time until charged | delta | 500 | 18.43 | 11.35 | 49.74 |

| Chỉ số | n | Thắng | Hoà | Thua | Tỉ lệ thắng [Wilson 95 %] |
|---|---|---|---|---|---|
| Time until charging starts | 500 | 321 | 153 | 26 | 64.2 % [59.9 %, 68.3 %] |
| Time until charged | 500 | 335 | 149 | 16 | 67.0 % [62.8 %, 71.0 %] |

