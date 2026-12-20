// Only fixed messages can cross the bridge. WebView diagnostics may include private data.
export class InstallStorageError extends Error {
  constructor(full = false) {
    super(
      full
        ? "无法保存共享安装记录，站点存储空间不足。请腾出空间后重试，勿清除工坊安装记录。"
        : "无法保存共享安装记录。请检查浏览器站点存储后重新扫描，不要清除已有安装记录。",
    );
  }
}
