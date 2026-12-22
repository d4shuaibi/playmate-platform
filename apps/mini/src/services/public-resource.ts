/**
 * 只用于公开展示数据。启动预取和页面共用请求，短时间内切换页面不重复下载。
 * 过期后回到页面重新拉取，失败不缓存。订单、账户、商品详情不使用此缓存。
 */
export function publicResource<T>(load: () => Promise<T>) {
  let value: T | null = null;
  let expires = 0;
  let pending: Promise<T> | undefined;
  const peek = () => (Date.now() < expires ? value : null);
  function get(): Promise<T> {
    const cached = peek();
    if (cached !== null) return Promise.resolve(cached);
    if (!pending) {
      pending = load()
        .then((result) => {
          value = result;
          expires = Date.now() + 10000;
          return result;
        })
        .finally(() => {
          pending = undefined;
        });
    }
    return pending;
  }
  return { get, peek };
}
