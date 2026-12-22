import Taro from "@tarojs/taro";
export const useCloudUpload =
  process.env.TARO_ENV === "weapp" && __APP_ENV__ === "production" && !!__CLOUD_ENV_ID__;
export async function uploadCloudFile(filePath: string, cloudPath: string) {
  const { fileID } = await Taro.cloud.uploadFile({
    filePath,
    cloudPath,
    config: { env: __CLOUD_ENV_ID__ }
  });
  if (!fileID) throw new Error("云存储上传失败");
  return fileID;
}
