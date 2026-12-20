/** 拒绝进程内存文件和浏览器临时地址，避免旧客户端继续保存易失图片。 */
export const isTemporaryImage = (url: string) =>
  /^(?:blob|data|file):/i.test(url) || /\/api\/files\/[a-f0-9-]{36}\/?(?:[?#]|$)/i.test(url);
