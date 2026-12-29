# ADR-0028 · Phân quyền Operator theo khu vực

**Trạng thái: Đã được thay thế bởi [ADR-0034](0034-gan-tram-truc-tiep-cho-operator.md).**

Một trạm thuộc một khu vực. Admin gán nhiều tài khoản Operator cho một khu vực và một tài khoản có thể được gán nhiều khu vực. Quyền nghiệp vụ lấy từ giao các khu vực được gán và các trạm của đơn vị trong hồ sơ Operator. Thao tác tài khoản, khu vực và lịch sử phân quyền thuộc Admin.

Khi nâng cấp, mỗi trạm cũ nhận một khu vực riêng để bảo toàn phạm vi truy cập hiện tại. Dashboard dùng `GET /sites` để nhận danh sách trạm trong phạm vi, rồi gửi `X-Site-Id` cho các API theo trạm. CSMS trả 404 cho trạm ngoài phạm vi và 403 cho Operator chưa được gán khu vực. Thu hồi quyền có hiệu lực kể từ request tiếp theo.
