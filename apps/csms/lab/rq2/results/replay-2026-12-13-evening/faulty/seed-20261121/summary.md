# RQ2 — Station Suggestion so với nearest compatible station

Nguồn: `rows.jsonl`

Delta = baseline − smart (phút; dương = smart nhanh hơn), chỉ trên request không `unavailable` (request thiếu tuyến, kể cả thiếu một phần, tính là unavailable và vẫn nằm trong n). Hoà = |delta| ≤ 1 phút (gồm mọi ca cùng trạm, vì cùng trạm thì delta = 0); thắng > +1, thua < −1. Chỉ số chính: Time until charging starts; chỉ số phụ: Time until charged. Thời gian cả hai bên tính theo trạng thái thật của kịch bản (chờ thật, trạm hỏng → đi vòng), không theo ước lượng của thuật toán gợi ý; khoảng tin cậy Wilson 95 % cho tỉ lệ thắng. Lái xe của cả hai bên theo thời gian tuyến Vietmap đã ghi; chỉ khi thiếu tuyến mới dùng đường thẳng BR-P41.

## faulty

Request: **500** · seed: 20261121 · `unavailable`: 2 (0.4 %) · lái xe theo đường thẳng (thiếu tuyến): 0 · smart thiếu một phần tuyến: 2 (do file ghi: 2) · cùng trạm: 196 · đi vòng: smart 0, baseline 54

| Chỉ số | Bên | n | TB | Trung vị | p90 |
|---|---|---|---|---|---|
| Time until charging starts | smart | 498 | 5.47 | 5.23 | 9.6 |
| Time until charging starts | baseline | 498 | 10.58 | 6.43 | 30 |
| Time until charging starts | delta | 498 | 5.1 | 0 | 23.23 |
| Time until charged | smart | 498 | 23.26 | 23.19 | 28.66 |
| Time until charged | baseline | 498 | 30.81 | 26.62 | 52.16 |
| Time until charged | delta | 498 | 7.55 | 1.74 | 26.57 |

| Chỉ số | n | Thắng | Hoà | Thua | Tỉ lệ thắng [Wilson 95 %] |
|---|---|---|---|---|---|
| Time until charging starts | 498 | 212 | 237 | 49 | 42.6 % [38.3 %, 47.0 %] |
| Time until charged | 498 | 268 | 225 | 5 | 53.8 % [49.4 %, 58.1 %] |

