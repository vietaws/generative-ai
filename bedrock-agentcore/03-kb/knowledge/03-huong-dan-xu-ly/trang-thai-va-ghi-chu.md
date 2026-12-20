# Hướng dẫn xử lý ticket — Trạng thái và ghi chú

Chỉ dùng 3 trạng thái:
- `open` (Mở): đã nhận ticket nhưng chưa bắt đầu xử lý hoặc chưa có người nhận.
- `in-progress` (Đang xử lý): đang chẩn đoán, chờ phê duyệt, cô lập, điều phối hoặc xác minh, kể cả khi đang chờ bộ phận khác. Leo thang không tạo trạng thái mới.
- `done` (Hoàn thành): công việc đã xong, người có thẩm quyền đã xác minh kết quả, hồ sơ và bàn giao đã đầy đủ.

Không đặt `done` chỉ vì đã viết ghi chú, đã gửi leo thang, đã yêu cầu thay thế hoặc đang có phương án tạm. Nếu có bằng chứng mới làm sự cố quay lại, chuyển ticket về `in-progress` và áp dụng quy tắc leo thang.

Mỗi category có 4 bước xử lý. Không bịa số đo, phê duyệt, vật tư, hành động hay bằng chứng hoàn thành. Ghi chú `resolverNote` viết bằng tiếng Việt, tối đa 2000 ký tự, nêu: đã kiểm tra gì, đã làm gì, kết quả, trạng thái hiện tại, việc còn lại, người phụ trách tiếp theo và mốc kiểm tra.
