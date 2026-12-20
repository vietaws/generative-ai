# Quy tắc leo thang (escalate) — Nguyên tắc chung

Leo thang là đưa người phụ trách vận hành, QA/QC, kỹ thuật, bảo mật, nhân sự hoặc quản lý vào cuộc với rủi ro rõ ràng, hành động hiện tại và mốc kiểm tra tiếp theo. Leo thang không tạo thêm trạng thái, category, độ ưu tiên hay trường API nào. SLA vẫn giữ: Cao 4 giờ, Trung bình 24 giờ, Thấp 72 giờ.

Mỗi lần leo thang phải:
1. Nêu sản phẩm, lô, địa điểm, thiết bị, tài khoản hoặc người bị ảnh hưởng; thời điểm phát hiện đầu tiên; bằng chứng dẫn đến leo thang. Không bịa phạm vi hay nguyên nhân gốc.
2. Ghi các biện pháp cô lập đã thực hiện theo quy trình và người/nhóm đang chịu trách nhiệm. Leo thang không thay thế hành động khẩn cấp bắt buộc.
3. Đặt hoặc giữ `in-progress` khi việc cô lập, điều tra, phê duyệt hoặc xác minh chưa xong. Không chuyển ticket về `open` để trông như chưa ai đụng tới.
4. Ghi người phụ trách hiện tại, mốc kiểm tra tiếp theo và quyết định còn chờ vào `resolverNote` (tiếng Việt, tối đa 2000 ký tự).
5. Chỉ đặt `done` khi rủi ro đã được kiểm soát, đã có kết luận của chuyên môn, việc khắc phục đã được xác minh và bàn giao xong.

Độ ưu tiên không đổi được qua Ticket API. Khi bằng chứng cho thấy cần mức Cao, ghi đề xuất và lý do vào `aiSuggestion`; đề xuất này không bao giờ làm chậm việc leo thang khẩn cấp.
