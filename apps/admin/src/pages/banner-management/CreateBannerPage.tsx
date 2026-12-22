import { verifyPublicImage } from "../../services/public-image";
import { ArrowLeftOutlined, CameraOutlined } from "@ant-design/icons";
import { Button, Card, Form, Input, InputNumber, Switch, Typography, Upload, message } from "antd";
import type { UploadFile } from "antd/es/upload/interface";
import { useState } from "react";
import { useNavigate } from "react-router-dom";
import { getAdminAuthSession } from "../../services/auth/session";
import { requestCreateBanner } from "../../services/home-content/api";
import { requestUploadFile } from "../../services/customer-service/api";
import {
  getOriginFileFromList,
  normalizeUploadFiles,
  resolveUploadUrlFromFileList
} from "../product-management/ProductFormUtils";

export const CreateBannerPage = () => {
  const session = getAdminAuthSession();
  const accessToken = session?.accessToken ?? "";
  const navigate = useNavigate();
  const [form] = Form.useForm();
  const [submitting, setSubmitting] = useState(false);

  const handleBack = () => {
    void navigate("/banner-management");
  };

  const handleSubmit = async (values: {
    title: string;
    linkUrl?: string;
    subtitle: string;
    imageFiles: UploadFile[];
    sortOrder?: number;
    enabled?: boolean;
  }) => {
    if (!accessToken) return;
    setSubmitting(true);
    try {
      let imageUrl = resolveUploadUrlFromFileList(values.imageFiles);
      const originFile = getOriginFileFromList(values.imageFiles);
      if (originFile) {
        const uploaded = await requestUploadFile(accessToken, originFile, "product");
        imageUrl = uploaded.url;
      }
      if (!originFile) await verifyPublicImage(imageUrl, "轮播图");
      if (!imageUrl) {
        message.error("请上传轮播图图片");
        return;
      }
      await requestCreateBanner(accessToken, {
        title: values.title,
        linkUrl: values.linkUrl?.trim() || null,
        subtitle: values.subtitle,
        imageUrl,
        sortOrder: values.sortOrder ?? 0,
        enabled: values.enabled ?? true
      });
      message.success("轮播图创建成功");
      void navigate("/banner-management");
    } catch (error) {
      message.error(error instanceof Error ? error.message : "创建失败");
    } finally {
      setSubmitting(false);
    }
  };

  return (
    <div className="space-y-6">
      <div className="flex items-center gap-3">
        <Button icon={<ArrowLeftOutlined />} onClick={handleBack}>
          返回列表
        </Button>
        <Typography.Title level={3} className="!mb-0">
          新增轮播图
        </Typography.Title>
      </div>

      <Card className="rounded-2xl border-0 shadow-sm">
        <Form
          form={form}
          layout="vertical"
          onFinish={(values: Parameters<typeof handleSubmit>[0]) => void handleSubmit(values)}
          initialValues={{ sortOrder: 0, enabled: true }}
          className="max-w-2xl"
        >
          <Form.Item label="标题" name="title" rules={[{ required: true, message: "请输入标题" }]}>
            <Input placeholder="请输入轮播图标题" />
          </Form.Item>

          <Form.Item
            label="副标题"
            name="subtitle"
            rules={[{ required: true, message: "请输入副标题" }]}
          >
            <Input placeholder="请输入副标题" />
          </Form.Item>

          <Form.Item
            label="轮播图图片"
            name="imageFiles"
            valuePropName="fileList"
            getValueFromEvent={normalizeUploadFiles}
            rules={[
              {
                validator: (_, fileList: UploadFile[]) => {
                  const hasUrl = Boolean(resolveUploadUrlFromFileList(fileList));
                  const hasFile = Boolean(getOriginFileFromList(fileList));
                  if (hasUrl || hasFile) return Promise.resolve();
                  return Promise.reject(new Error("请上传轮播图图片"));
                }
              }
            ]}
          >
            <Upload
              listType="picture-card"
              maxCount={1}
              beforeUpload={() => {
                return false;
              }}
            >
              <div className="flex flex-col items-center gap-2">
                <CameraOutlined />
                <span className="text-xs">上传图片</span>
              </div>
            </Upload>
          </Form.Item>

          <Form.Item
            name="linkUrl"
            label="小程序跳转路径"
            extra="可填 /pages/guide/index 或 /pages/goods-detail/index?id=商品编号"
            rules={[
              { pattern: /^\/?pages\/[\w-]+\/index(?:\?\S+)?$/, message: "请填写小程序内页面路径" }
            ]}
          >
            <Input allowClear placeholder="/pages/category/index" />
          </Form.Item>
          <Form.Item label="排序（数字越小越靠前）" name="sortOrder">
            <InputNumber min={0} className="w-full" />
          </Form.Item>

          <Form.Item label="是否启用" name="enabled" valuePropName="checked">
            <Switch checkedChildren="启用" unCheckedChildren="停用" />
          </Form.Item>

          <Form.Item>
            <Button type="primary" htmlType="submit" loading={submitting}>
              创建
            </Button>
          </Form.Item>
        </Form>
      </Card>
    </div>
  );
};
