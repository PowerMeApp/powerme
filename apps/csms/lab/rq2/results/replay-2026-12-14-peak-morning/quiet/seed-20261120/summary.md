# RQ2 — Station Suggestion so với nearest compatible station

Nguồn: `rows.jsonl`

Delta = baseline − smart (phút; dương = smart nhanh hơn), chỉ trên request không `unavailable` (request thiếu tuyến, kể cả thiếu một phần, tính là unavailable và vẫn nằm trong n). Hoà = |delta| ≤ 1 phút (gồm mọi ca cùng trạm, vì cùng trạm thì delta = 0); thắng > +1, thua < −1. Chỉ số chính: Time until charging starts; chỉ số phụ: Time until charged. Thời gian cả hai bên tính theo trạng thái thật của kịch bản (chờ thật, trạm hỏng → đi vòng), không theo ước lượng của thuật toán gợi ý; khoảng tin cậy Wilson 95 % cho tỉ lệ thắng. Lái xe của cả hai bên theo thời gian tuyến Vietmap đã ghi; chỉ khi thiếu tuyến mới dùng đường thẳng BR-P41.

## quiet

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

