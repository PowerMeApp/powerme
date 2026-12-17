# RQ2 — Station Suggestion so với nearest compatible station

Nguồn: `rows.jsonl`

Delta = baseline − smart (phút; dương = smart nhanh hơn), chỉ trên request không `unavailable` (request thiếu tuyến, kể cả thiếu một phần, tính là unavailable và vẫn nằm trong n). Hoà = |delta| ≤ 1 phút (gồm mọi ca cùng trạm, vì cùng trạm thì delta = 0); thắng > +1, thua < −1. Chỉ số chính: Time until charging starts; chỉ số phụ: Time until charged. Thời gian cả hai bên tính theo trạng thái thật của kịch bản (chờ thật, trạm hỏng → đi vòng), không theo ước lượng của thuật toán gợi ý; khoảng tin cậy Wilson 95 % cho tỉ lệ thắng. Lái xe của cả hai bên theo thời gian tuyến Vietmap đã ghi; chỉ khi thiếu tuyến mới dùng đường thẳng BR-P41.

## faulty

Request: **500** · seed: 20261122 · `unavailable`: 1 (0.2 %) · lái xe theo đường thẳng (thiếu tuyến): 0 · smart thiếu một phần tuyến: 1 (do file ghi: 1) · cùng trạm: 205 · đi vòng: smart 0, baseline 71

| Chỉ số | Bên | n | TB | Trung vị | p90 |
|---|---|---|---|---|---|
| Time until charging starts | smart | 499 | 5.45 | 5.15 | 8.72 |
| Time until charging starts | baseline | 499 | 10.82 | 6.41 | 32.9 |
| Time until charging starts | delta | 499 | 5.37 | 0 | 25.67 |
| Time until charged | smart | 499 | 23.5 | 23.37 | 28.63 |
| Time until charged | baseline | 499 | 31.49 | 27.63 | 52.3 |
| Time until charged | delta | 499 | 7.99 | 1.8 | 27.03 |

| Chỉ số | n | Thắng | Hoà | Thua | Tỉ lệ thắng [Wilson 95 %] |
|---|---|---|---|---|---|
| Time until charging starts | 499 | 207 | 248 | 44 | 41.5 % [37.2 %, 45.9 %] |
| Time until charged | 499 | 267 | 226 | 6 | 53.5 % [49.1 %, 57.8 %] |

