export async function verifyPublicImage(url: string | undefined, label: string): Promise<string> {
  if (url && /\/api\/files\/[a-f0-9-]{36}\/?(?:[?#]|$)/i.test(url))
    throw new Error(label + "为旧版临时图片，请重新上传");
  if (!url || !/^https?:\/\//i.test(url)) throw new Error(label + "缺少永久地址，请重新上传");
  const img = new Image();
  await new Promise<void>((resolve, reject) => {
    const timer = window.setTimeout(() => fail(), 15000);
    function fail() {
      window.clearTimeout(timer);
      reject(new Error(label + "无法读取，请重新上传或检查图片服务"));
    }
    img.onerror = fail;
    img.onload = () => {
      window.clearTimeout(timer);
      resolve();
    };
    img.src = url;
  });
  return url;
}
