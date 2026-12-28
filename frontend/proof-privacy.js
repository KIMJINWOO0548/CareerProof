// Only pass masked values to the application studio, local generators and MCP output.
export function maskPrivate(value) {
  return String(value ?? "")
    .replace(/(^|\n)([ \t]*(?:성명|이름|집주소|거주지|생년월일|주소|name|address)[ \t]*[:：][ \t]*)[^\n]+/giu, "$1$2[개인정보]")
    .replace(/[\w.+-]+@[\w.-]+\.[a-z]{2,}/giu, "[이메일]")
    .replace(/(?<!\d)\d{6}[- \t]?[1-8]\d{6}(?!\d)/gu, "[주민번호]")
    .replace(/(?<!\d)(?:(?:\+?82[-. \t]?(?:\(0\))?|0)(?:1[016789]|2|[3-6]\d|70)[-. \t]?\d{3,4}[-. \t]?\d{4})(?!\d)/gu, "[전화번호]");
}

export function hasPrivate(text) {
  return maskPrivate(text) !== text || /\[(?:개인정보|이메일|주민번호|전화번호)\]/u.test(text);
}
