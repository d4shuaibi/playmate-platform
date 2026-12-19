/** 微信小程序中仅依赖基础 JS 的查询参数编码。 */
export class QueryParams {
  private values = new Map<string, string>();
  set(key: string, value: string) {
    this.values.set(key, value);
  }
  toString() {
    return Array.from(
      this.values,
      ([key, value]) => encodeURIComponent(key) + "=" + encodeURIComponent(value)
    ).join("&");
  }
}
