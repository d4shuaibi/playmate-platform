import { requestUploadFile } from "../../services/customer-service/api";
import { ArrowLeftOutlined, IdcardOutlined } from "@ant-design/icons";
import { Button, Card, Form, Input, Spin, Typography, Upload, message } from "antd";
import type { UploadFile } from "antd/es/upload/interface";
import { useCallback, useEffect, useState } from "react";
import { useNavigate, useParams } from "react-router-dom";
import { getAdminAuthSession } from "../../services/auth/session";
import { getValidAdminAccessToken } from "../../services/auth/token";
import { uploadDocument, documentPreview } from "../../services/worker/api";
import { requestUpdateWorker, requestWorker } from "../../services/worker/api";
import {
  buildDoneUploadFileFromUrl,
  getOriginFileFromList,
  resolveUploadUrlFromFileList
} from "./worker-form-utils";

type EditWorkerFormValues = {
  idNo: string;
  workerNickname: string;
  maps?: string;
  skills?: string;
  voice?: string;
  experience?: string;
  bio: string;
  albumFiles: UploadFile[];
  avatarFiles: UploadFile[];
  address: string;
  idCardFrontFiles: UploadFile[];
  idCardBackFiles: UploadFile[];
};

export const EditWorkerPage = () => {
  const { id } = useParams<{ id: string }>();
  const [form] = Form.useForm<EditWorkerFormValues>();
  const navigate = useNavigate();
  const session = getAdminAuthSession();
  const accessToken = session?.accessToken ?? "";
  const [owner, setOwner] = useState("");
  const [pageLoading, setPageLoading] = useState(true);
  const [submitting, setSubmitting] = useState(false);

  const normalizeUploadFiles = (event: { fileList: UploadFile[] } | UploadFile[]) => {
    if (Array.isArray(event)) {
      return event;
    }
    return event?.fileList ?? [];
  };

  const handleGoBack = () => {
    void navigate("/worker-management");
  };

  const loadDetail = useCallback(() => {
    if (!id?.trim()) {
      message.error("无效的打手 ID");
      void navigate("/worker-management");
      return;
    }
    if (!accessToken) {
      message.error("登录已失效，请重新登录");
      void navigate("/login");
      return;
    }
    setPageLoading(true);
    void (async () => {
      try {
        const worker = await requestWorker(accessToken, id.trim());
        setOwner(worker.userId);
        form.setFieldsValue({
          idNo: worker.idNo ?? "",
          workerNickname: worker.workerNickname ?? "",
          maps: worker.maps,
          skills: worker.skills,
          voice: worker.voice,
          experience: worker.experience,
          bio: worker.bio ?? "",
          albumFiles: (worker.album ?? []).map((url, i) =>
            buildDoneUploadFileFromUrl({ uid: "album-" + i, url, name: "相册" + (i + 1) })
          ),
          avatarFiles: worker.workerAvatar
            ? [
                buildDoneUploadFileFromUrl({
                  uid: "public-avatar",
                  url: worker.workerAvatar,
                  name: "打手头像"
                })
              ]
            : [],
          address: worker.address ?? "",
          idCardFrontFiles: worker.idCardFrontUrl
            ? [
                {
                  ...buildDoneUploadFileFromUrl({
                    uid: "id-card-front",
                    url: worker.idCardFrontUrl,
                    name: "id-card-front"
                  }),
                  thumbUrl: await documentPreview(accessToken, worker.idCardFrontUrl)
                }
              ]
            : [],
          idCardBackFiles: worker.idCardBackUrl
            ? [
                {
                  ...buildDoneUploadFileFromUrl({
                    uid: "id-card-back",
                    url: worker.idCardBackUrl,
                    name: "id-card-back"
                  }),
                  thumbUrl: await documentPreview(accessToken, worker.idCardBackUrl)
                }
              ]
            : []
        });
      } catch (error) {
        message.error(error instanceof Error ? error.message : "加载打手详情失败");
        void navigate("/worker-management");
      } finally {
        setPageLoading(false);
      }
    })();
  }, [accessToken, form, id, navigate]);

  useEffect(() => {
    loadDetail();
  }, [loadDetail]);

  const handleSubmit = () => {
    if (!id?.trim()) return;
    void (async () => {
      try {
        const values = await form.validateFields();
        let accessToken: string;
        try {
          accessToken = await getValidAdminAccessToken();
        } catch {
          message.error("登录已失效，请重新登录");
          void navigate("/login");
          return;
        }

        setSubmitting(true);

        let idCardFrontUrl = resolveUploadUrlFromFileList(values.idCardFrontFiles);
        const frontNewFile = getOriginFileFromList(values.idCardFrontFiles);
        if (!idCardFrontUrl && frontNewFile) {
          const uploaded = await uploadDocument(accessToken, owner, frontNewFile);
          idCardFrontUrl = uploaded.url;
        }

        let idCardBackUrl = resolveUploadUrlFromFileList(values.idCardBackFiles);
        const backNewFile = getOriginFileFromList(values.idCardBackFiles);
        if (!idCardBackUrl && backNewFile) {
          const uploaded = await uploadDocument(accessToken, owner, backNewFile);
          idCardBackUrl = uploaded.url;
        }

        const avatar = getOriginFileFromList(values.avatarFiles);
        const workerAvatar = avatar
          ? (await requestUploadFile(accessToken, avatar)).url
          : (resolveUploadUrlFromFileList(values.avatarFiles) ?? "");
        const album = await Promise.all(
          (values.albumFiles ?? []).map(async (item) => {
            const file = getOriginFileFromList([item]);
            const url = file
              ? (await requestUploadFile(accessToken, file)).url
              : resolveUploadUrlFromFileList([item]);
            if (!url) throw Error("相册有图片上传失败");
            return url;
          })
        );
        await requestUpdateWorker(accessToken, id.trim(), {
          album,
          workerNickname: values.workerNickname?.trim() || undefined,
          maps: values.maps?.trim() ?? "",
          skills: values.skills?.trim() ?? "",
          voice: values.voice?.trim() ?? "",
          experience: values.experience?.trim() ?? "",
          bio: values.bio?.trim() ?? "",
          workerAvatar,
          idNo: values.idNo.trim(),
          address: values.address.trim(),
          idCardFrontUrl: idCardFrontUrl ?? "",
          idCardBackUrl: idCardBackUrl ?? ""
        });

        message.success("保存成功");
        void navigate("/worker-management");
      } catch (error) {
        const errorMessage = error instanceof Error ? error.message : "提交失败";
        if (errorMessage.includes("required")) return;
        message.error(errorMessage);
      } finally {
        setSubmitting(false);
      }
    })();
  };

  return (
    <div className="space-y-6">
      <div className="flex items-center justify-between">
        <div>
          <Typography.Title level={3} className="!mb-1">
            修改打手资料
          </Typography.Title>
          <Typography.Paragraph className="!mb-0 !text-slate-500">
            请核实昵称和头像后保存。公开资料将立即展示给老板，历史订单保持原名。
          </Typography.Paragraph>
        </div>
        <Button icon={<ArrowLeftOutlined />} onClick={handleGoBack}>
          返回打手管理
        </Button>
      </div>

      <Card className="rounded-2xl border-0 shadow-sm" bodyStyle={{ padding: 24 }}>
        <Spin spinning={pageLoading}>
          <Form form={form} layout="vertical">
            <div className="grid grid-cols-1 gap-6 lg:grid-cols-[1fr_1fr]">
              <div className="space-y-6">
                <Form.Item label="打手昵称（公开）" name="workerNickname">
                  <Input placeholder="2～12 字，留空保留原名" />
                </Form.Item>
                <Form.Item label="擅长地图" name="maps">
                  <Input maxLength={60} />
                </Form.Item>
                <Form.Item label="服务特长" name="skills">
                  <Input maxLength={60} />
                </Form.Item>
                <Form.Item label="语音沟通（可开麦／听指挥等）" name="voice">
                  <Input maxLength={60} />
                </Form.Item>
                <Form.Item label="游戏时长及段位（自述）" name="experience">
                  <Input maxLength={60} />
                </Form.Item>
                <Form.Item label="打手简介（公开）" name="bio">
                  <Input.TextArea rows={2} maxLength={100} showCount />
                </Form.Item>
                <Form.Item
                  label="打手头像（公开）"
                  name="avatarFiles"
                  valuePropName="fileList"
                  getValueFromEvent={normalizeUploadFiles}
                >
                  <Upload
                    listType="picture-card"
                    accept="image/png,image/jpeg,image/webp"
                    maxCount={1}
                    beforeUpload={() => false}
                  >
                    选择头像
                  </Upload>
                </Form.Item>
                <Form.Item
                  label="打手相册（公开，最多 9 张）"
                  name="albumFiles"
                  valuePropName="fileList"
                  getValueFromEvent={normalizeUploadFiles}
                >
                  <Upload
                    listType="picture-card"
                    multiple
                    accept="image/png,image/jpeg,image/webp"
                    maxCount={9}
                    beforeUpload={() => false}
                  >
                    添加照片
                  </Upload>
                </Form.Item>
                <Form.Item label="身份证号" name="idNo">
                  <Input placeholder="请输入身份证号码" />
                </Form.Item>

                <Form.Item label="现居住地信息" name="address">
                  <Input.TextArea rows={3} placeholder="请输入详细现居住地址" />
                </Form.Item>
              </div>

              <div className="space-y-6">
                <Form.Item
                  label="身份证正面"
                  name="idCardFrontFiles"
                  valuePropName="fileList"
                  getValueFromEvent={normalizeUploadFiles}
                >
                  <Upload
                    listType="picture-card"
                    maxCount={1}
                    beforeUpload={() => {
                      return false;
                    }}
                  >
                    <div className="flex flex-col items-center gap-2">
                      <IdcardOutlined />
                      <span className="text-xs">上传正面</span>
                    </div>
                  </Upload>
                </Form.Item>

                <Form.Item
                  label="身份证反面"
                  name="idCardBackFiles"
                  valuePropName="fileList"
                  getValueFromEvent={normalizeUploadFiles}
                >
                  <Upload
                    listType="picture-card"
                    maxCount={1}
                    beforeUpload={() => {
                      return false;
                    }}
                  >
                    <div className="flex flex-col items-center gap-2">
                      <IdcardOutlined />
                      <span className="text-xs">上传反面</span>
                    </div>
                  </Upload>
                </Form.Item>
              </div>
            </div>

            <div className="mt-6 flex justify-end gap-2 border-t border-slate-100 pt-4">
              <Button onClick={handleGoBack}>取消</Button>
              <Button type="primary" loading={submitting} onClick={handleSubmit}>
                保存
              </Button>
            </div>
          </Form>
        </Spin>
      </Card>
    </div>
  );
};
