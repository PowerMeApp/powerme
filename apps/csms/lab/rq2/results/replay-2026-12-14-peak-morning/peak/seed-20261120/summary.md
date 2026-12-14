# RQ2 — Station Suggestion so với nearest compatible station

Nguồn: `rows.jsonl`

Delta = baseline − smart (phút; dương = smart nhanh hơn), chỉ trên request không `unavailable` (request thiếu tuyến, kể cả thiếu một phần, tính là unavailable và vẫn nằm trong n). Hoà = |delta| ≤ 1 phút (gồm mọi ca cùng trạm, vì cùng trạm thì delta = 0); thắng > +1, thua < −1. Chỉ số chính: Time until charging starts; chỉ số phụ: Time until charged. Thời gian cả hai bên tính theo trạng thái thật của kịch bản (chờ thật, trạm hỏng → đi vòng), không theo ước lượng của thuật toán gợi ý; khoảng tin cậy Wilson 95 % cho tỉ lệ thắng. Lái xe của cả hai bên theo thời gian tuyến Vietmap đã ghi; chỉ khi thiếu tuyến mới dùng đường thẳng BR-P41.

## peak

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

