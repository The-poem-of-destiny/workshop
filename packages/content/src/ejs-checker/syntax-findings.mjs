export function syntaxFindings(entry, parsed) {
  const isNonEjs = entry.sourceType === "regex" || entry.sourceType === "start";
  const syntaxRule = isNonEjs ? "JS-PARSE" : "EJS-PARSE";
  return [
    ...parsed.errors.map((error) => ({
      ruleId: syntaxRule,
      severity: "high",
      index: error.index,
      title:
        entry.sourceType === "start"
          ? "开局设定中的内嵌脚本无法解析"
          : entry.sourceType === "regex"
            ? "正则中的脚本无法解析"
            : "EJS 无法解析",
      detail: error.message,
      suggestion: "根据标出的行列检查脚本语法；修复后重新选择文件检查。",
    })),
    ...parsed.internalErrors.map((error) => ({
      ruleId: error.kind === "limit" ? "CHECKER-LIMIT" : "CHECKER-INTERNAL",
      severity: "high",
      index: 0,
      title: error.kind === "limit" ? "内容体量超出自动检查上限" : "代码检查暂时无法完成",
      detail: error.kind === "limit" ? error.message : "检查服务未能完成本次检查，这不代表您的代码有语法错误。",
      suggestion:
        error.kind === "limit"
          ? "这不代表内容违规。你仍可直接提交，系统将交由远程或人工审核复核。"
          : "请联系管理员，并附上当前页面截图。",
    })),
  ];
}
