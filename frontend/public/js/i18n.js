export const LABELS = Object.freeze({
  category: Object.freeze({
    technical: 'Kỹ thuật',
    business: 'Kinh doanh',
    account: 'Tài khoản',
    leave: 'Nghỉ phép',
    device: 'Yêu cầu thiết bị'
  }),
  priority: Object.freeze({
    low: 'Thấp',
    medium: 'Trung bình',
    high: 'Cao'
  }),
  status: Object.freeze({
    open: 'Mở',
    'in-progress': 'Đang xử lý',
    done: 'Hoàn thành'
  })
});

export const TEXT = Object.freeze({
  appTitle: 'Quản lý ticket',
  appSubtitle: 'Hỗ trợ vận hành nông nghiệp và chế biến thực phẩm',
  auth: {
    loginTitle: 'Đăng nhập',
    registerTitle: 'Đăng ký tài khoản',
    verifyTitle: 'Xác minh email',
    email: 'Email',
    password: 'Mật khẩu',
    code: 'Mã xác minh',
    login: 'Đăng nhập',
    register: 'Đăng ký',
    verify: 'Xác minh',
    resend: 'Gửi lại mã',
    noAccount: 'Chưa có tài khoản?',
    haveAccount: 'Đã có tài khoản?',
    working: 'Đang xử lý…',
    verifySent: (email) => `Nhập mã xác minh đã gửi đến ${email}.`,
    registerSuccess: 'Đăng ký thành công. Vui lòng kiểm tra email để lấy mã xác minh.',
    confirmSuccess: 'Xác minh thành công. Vui lòng đăng nhập.',
    resendSuccess: 'Đã gửi lại mã xác minh.',
    signOut: 'Đăng xuất'
  },
  fields: {
    ticketId: 'Mã ticket',
    title: 'Tiêu đề',
    description: 'Mô tả',
    category: 'Danh mục',
    priority: 'Mức ưu tiên',
    status: 'Trạng thái',
    createdAt: 'Ngày tạo',
    updatedAt: 'Cập nhật lần cuối',
    dueAt: 'Hạn xử lý',
    resolvedAt: 'Ngày hoàn thành',
    createdBy: 'Người tạo',
    resolver: 'Người xử lý',
    resolverNote: 'Ghi chú xử lý',
    aiSuggestion: 'Gợi ý AI',
    source: 'Nguồn',
    updatedBy: 'Người cập nhật',
    channel: 'Tạo qua kênh',
    updatedChannel: 'Cập nhật qua kênh'
  },
  actions: {
    create: 'Tạo ticket',
    refresh: 'Làm mới',
    take: 'Nhận xử lý',
    done: 'Hoàn thành',
    save: 'Lưu',
    close: 'Đóng',
    cancel: 'Hủy'
  },
  filters: {
    title: 'Bộ lọc ticket',
    all: 'Tất cả',
    overdueOnly: 'Chỉ hiện quá hạn',
    search: 'Tìm theo mã, tiêu đề, mô tả',
    category: 'Lọc theo danh mục',
    status: 'Lọc theo trạng thái',
    priority: 'Lọc theo mức ưu tiên'
  },
  list: {
    pageTitle: 'Danh sách ticket',
    loading: 'Đang tải danh sách ticket…',
    empty: 'Không có ticket phù hợp.',
    overdue: 'Quá hạn SLA',
    noResolver: 'Chưa có người xử lý',
    noNote: 'Chưa có ghi chú',
    noSuggestion: 'Chưa có gợi ý',
    count: (count) => `${count} ticket`
  },
  sourceLabels: {
    manual: 'Tạo thủ công',
    seed: 'Dữ liệu mẫu',
    agent: 'Tạo bởi AI Agent'
  },
  // channel and updatedChannel come from the token's client, not from the form.
  channelLabels: {
    web: 'Website Ticket App',
    quick: 'AWS Quick',
    onex: 'OneX Agent',
    unknown: 'Không xác định'
  },
  // createdBy / updatedBy values that are not a person's email.
  actorLabels: {
    'onex-agent': 'OneX Agent'
  },
  dialog: {
    createTitle: 'Tạo ticket mới',
    detailTitle: 'Chi tiết ticket',
    createSuccess: 'Đã tạo ticket mới.',
    updateSuccess: 'Đã cập nhật ticket.'
  },
  quickSetup: {
    open: 'AWS Quick setup',
    title: 'Thiết lập AWS Quick',
    back: '← Quay lại ticket',
    intro: 'Sao chép cấu hình Custom OAuth app và tải OpenAPI spec để tạo connector cho AWS Quick.',
    regionNote: 'AWS Quick có thể ở bất kỳ AWS Region nào. Ticket_API, Cognito và dữ liệu ticket vẫn ở ap-southeast-1.',
    copy: 'Sao chép',
    copyLabel: (label) => `Sao chép ${label}`,
    retry: 'Thử lại',
    loadingConfig: 'Đang tải cấu hình Quick…',
    configTitle: 'Cấu hình Custom OAuth app',
    configNote: 'Dán các giá trị này vào form Custom OAuth app của AWS Quick. Các trường chỉ đọc; dùng nút Sao chép để tránh sai ký tự.',
    configError: 'Không thể tải cấu hình Quick. Kiểm tra kết nối hoặc đăng nhập lại, rồi thử lại.',
    configInvalid: 'Cấu hình Quick trả về không đầy đủ. Vui lòng thử lại sau.',
    fields: {
      baseUrl: 'Base URL',
      clientId: 'Client ID',
      domainUrl: 'Domain URL',
      authorizationUrl: 'Authorization URL',
      tokenUrl: 'Token URL',
      clientSecret: 'Client secret'
    },
    publicClient: 'Public OAuth client',
    publicClientNote: 'Để trống (không chọn). Quick_Client là confidential client; không bật tùy chọn này.',
    redirects: {
      title: 'Redirect URL đã đăng ký',
      note: 'Danh sách này chỉ để đối chiếu; không dán các URL này vào trường Redirect URL của Quick.',
      empty: 'Chưa có Redirect URL nào được đăng ký.',
      placeholderBadge: 'Placeholder — không phải callback hoạt động',
      placeholderOnly: 'Chưa có callback thật của Quick_Account nào được đăng ký. Placeholder không thể hoàn tất đăng nhập; chủ sở hữu cần đăng ký Redirect URL thật trước khi đăng nhập.',
      howTitle: 'Đăng ký callback của Quick',
      exact: 'Trường Redirect URL là callback do Quick tự điền trong form Custom OAuth app. Sao chép chính xác giá trị đó, không tự gõ lại và không thay bằng tên miền website của Web_App. Phải đăng ký giá trị này trước khi đăng nhập.',
      owner: 'Chỉ chủ sở hữu demo mới đăng ký callback mới bằng lệnh sau, rồi chờ triển khai xong:',
      noWeb: 'Không dùng tên miền website của Web_App làm Redirect URL. Trang này không có thao tác triển khai hạ tầng.'
    },
    secret: {
      title: 'Client secret',
      warning: 'Secret này dùng chung cho mọi Quick_Account. Không commit, không gửi ra ngoài nhóm demo tin cậy và không nhập vào website không tin cậy. Chỉ dùng với dữ liệu demo hoặc seed.',
      help: 'Secret chỉ được lấy khi bạn chọn Hiện secret hoặc Sao chép secret, và chỉ giữ trong bộ nhớ của trang.',
      reveal: 'Hiện secret',
      hide: 'Ẩn secret',
      copy: 'Sao chép secret',
      working: 'Đang lấy secret…',
      revealed: 'Secret đang hiển thị.',
      hidden: 'Đã ẩn và xóa secret khỏi bộ nhớ trang.',
      copied: 'Đã sao chép client secret.',
      unavailable: 'Cognito không trả về secret đang hoạt động. Không có giá trị cũ hoặc placeholder nào được dùng.',
      rotationTitle: 'Secret không khả dụng hoặc đã xoay',
      rotationPath: 'quick/docs/01-connector.md',
      rotationIntro: 'Hãy lấy secret đang hoạt động từ bản ghi xoay secret bảo mật của chủ sở hữu connector. Quy trình đầy đủ nằm trong quick/docs/01-connector.md (mục 7). Không thể đọc lại các secret được thêm khi xoay từ Cognito.',
      rotationLink: 'Xem hướng dẫn xoay secret (quick/docs/01-connector.md)',
      manual: 'Không thể sao chép tự động. Secret đã được hiện và chọn; nhấn Ctrl+C (Windows/Linux) hoặc ⌘C (macOS) để sao chép.'
    },
    download: {
      title: 'Tải OpenAPI spec',
      note: 'Tải file JSON đã xác thực để import vào AWS Quick. File chỉ chứa listTickets, getTicket và updateTicket.',
      action: 'Download ticket-api.openapi.json',
      downloading: 'Đang tải ticket-api.openapi.json…',
      success: 'Đã tải ticket-api.openapi.json.',
      failure: 'Không thể tải OpenAPI spec. Không có file nào được lưu; vui lòng thử lại.'
    },
    status: {
      copied: (label) => `Đã sao chép ${label}.`,
      copyManual: (label) => `Không thể sao chép tự động ${label}. Giá trị đã được chọn; nhấn Ctrl+C (Windows/Linux) hoặc ⌘C (macOS) để sao chép.`
    }
  },
  messages: {
    network: 'Không thể kết nối máy chủ. Vui lòng thử lại.',
    sessionExpired: 'Phiên đăng nhập đã hết hạn. Vui lòng đăng nhập lại.',
    required: 'Vui lòng nhập đầy đủ thông tin.',
    titleTooLong: 'Tiêu đề không được vượt quá 200 ký tự.',
    descriptionTooLong: 'Mô tả không được vượt quá 5000 ký tự.',
    resolverNoteTooLong: 'Ghi chú không được vượt quá 2000 ký tự.',
    createFailed: 'Không thể tạo ticket. Vui lòng thử lại.',
    updateFailed: 'Không thể cập nhật ticket. Vui lòng thử lại.',
    loadFailed: 'Không thể tải dữ liệu ticket. Vui lòng thử lại.'
  }
});

const AUTH_ERRORS = Object.freeze({
  UsernameExistsException: 'Email này đã được đăng ký.',
  InvalidPasswordException: 'Mật khẩu phải có ít nhất 8 ký tự, gồm chữ hoa, chữ thường và số.',
  InvalidParameterException: 'Thông tin không hợp lệ. Vui lòng kiểm tra lại.',
  CodeMismatchException: 'Mã xác minh không đúng.',
  ExpiredCodeException: 'Mã xác minh đã hết hạn. Vui lòng yêu cầu mã mới.',
  NotAuthorizedException: 'Email hoặc mật khẩu không đúng.',
  UserNotConfirmedException: 'Tài khoản chưa được xác minh.',
  LimitExceededException: 'Bạn thao tác quá nhiều lần. Vui lòng thử lại sau.',
  TooManyRequestsException: 'Bạn thao tác quá nhiều lần. Vui lòng thử lại sau.',
  UserNotFoundException: 'Email hoặc mật khẩu không đúng.',
  NETWORK_ERROR: 'Không thể kết nối dịch vụ đăng nhập. Vui lòng thử lại.'
});

const API_ERRORS = Object.freeze({
  INVALID_JSON: 'Dữ liệu gửi lên không hợp lệ.',
  REQUIRED: 'Vui lòng nhập đầy đủ thông tin bắt buộc.',
  TOO_LONG: 'Nội dung vượt quá độ dài cho phép.',
  INVALID_ENUM: 'Giá trị không hợp lệ.',
  INVALID_EMAIL: 'Email người xử lý không hợp lệ.',
  UNKNOWN_FIELD: 'Dữ liệu chứa trường không được hỗ trợ.',
  EMPTY_PATCH: 'Không có thay đổi để lưu.',
  UNAUTHORIZED: 'Phiên đăng nhập không hợp lệ. Vui lòng đăng nhập lại.',
  FORBIDDEN: 'Phiên đăng nhập không thuộc Web_App. Vui lòng đăng nhập lại.',
  SECRET_UNAVAILABLE: 'Cognito không trả về secret đang hoạt động. Vui lòng dùng bản ghi xoay secret của chủ sở hữu.',
  NOT_FOUND: 'Không tìm thấy ticket.',
  CONFLICT: 'Ticket đã tồn tại.',
  INTERNAL: 'Máy chủ gặp lỗi. Vui lòng thử lại sau.',
  NETWORK_ERROR: TEXT.messages.network
});

export function authErrorMessage(code) {
  return typeof code === 'string' && Object.hasOwn(AUTH_ERRORS, code)
    ? AUTH_ERRORS[code]
    : 'Đã xảy ra lỗi. Vui lòng thử lại.';
}

export function apiErrorMessage(code, field) {
  const message = typeof code === 'string' && Object.hasOwn(API_ERRORS, code)
    ? API_ERRORS[code]
    : 'Đã xảy ra lỗi. Vui lòng thử lại.';
  const fieldLabel = typeof field === 'string' && Object.hasOwn(TEXT.fields, field) ? TEXT.fields[field] : '';
  return fieldLabel ? `${message} (${fieldLabel})` : message;
}

function lookup(labels, value) {
  return typeof value === 'string' && Object.hasOwn(labels, value) ? labels[value] : value;
}

export function actorLabel(actor) {
  return lookup(TEXT.actorLabels, actor);
}

export function channelLabel(channel) {
  return lookup(TEXT.channelLabels, channel);
}

export function sourceLabel(source) {
  return lookup(TEXT.sourceLabels, source);
}
