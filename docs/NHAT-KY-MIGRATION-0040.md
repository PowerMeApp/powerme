# Migration 0040 — Biểu giá riêng theo trạm

Thêm `tariff_periods.site_id`. Dữ liệu đã có giữ NULL để tiếp tục làm biểu giá chung của đơn vị. Khóa duy nhất thêm site và coi hai NULL là trùng. Chỉ mục site hỗ trợ tra biểu giá và khóa ngoại.

CSMS dùng giá riêng đang hiệu lực theo ngày Việt Nam. Nếu ngày đó trạm chưa có giá riêng, CSMS dùng giá chung. Giá riêng được lập từ ngày mai để giữ nguyên giá của ngày đang vận hành.
