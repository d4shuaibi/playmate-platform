import Taro from "@tarojs/taro";

/** 浏览器只读取本地选择的图片，和小程序共用凭证接口的 base64 格式。 */
export async function readProof(filePath: string): Promise<string> {
  if (process.env.TARO_ENV === "h5") {
    const blob = await (await fetch(filePath)).blob();
    if (blob.size > 5 * 1024 * 1024) throw Error("单张截图不得超过5MB");
    return new Promise<string>((resolve, reject) => {
      const reader = new FileReader();
      reader.onload = () => resolve(String(reader.result).split(",")[1]);
      reader.onerror = () => reject(Error("截图读取失败"));
      reader.readAsDataURL(blob);
    });
  }
  return new Promise<string>((resolve, reject) => {
    Taro.getFileSystemManager().readFile({
      filePath,
      encoding: "base64",
      success: ({ data }) =>
        typeof data === "string" && data.length <= 7000000
          ? resolve(data)
          : reject(Error("单张截图不得超过5MB")),
      fail: () => reject(Error("截图读取失败，请重新选择"))
    });
  });
}
