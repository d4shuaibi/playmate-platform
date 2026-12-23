import { ArrowLeftOutlined } from "@ant-design/icons";
import { Select, AutoComplete, Button, Card, Form, Input, Typography, message } from "antd";
import { useEffect, useState } from "react";
import { useNavigate, useParams } from "react-router-dom";
import { getAdminAuthSession } from "../../services/auth/session";
import {
  requestProductCategories,
  requestProductCategoryDetail,
  requestUpdateProductCategory,
  requestCreateProductCategory
} from "../../services/product-category/api";

type CreateProductCategoryFormValues = {
  gameName: string;
  gamePlatform: "pc" | "mobile";
  name: string;
};

export const CreateProductCategoryPage = () => {
  const [form] = Form.useForm<CreateProductCategoryFormValues>();
  const navigate = useNavigate();
  const session = getAdminAuthSession();
  const accessToken = session?.accessToken ?? "";

  const { id } = useParams();
  const [ready, setReady] = useState(!id);
  const [games, setGames] = useState(["三角洲行动"]);
  useEffect(() => {
    if (!accessToken) return;
    void requestProductCategories(accessToken)
      .then((r) => setGames([...new Set(["三角洲行动", ...r.items.map((i) => i.gameName)])]))
      .catch(() => message.error("游戏列表加载失败"));
    if (id)
      void requestProductCategoryDetail(accessToken, id)
        .then((row) => {
          form.setFieldsValue(row);
          setReady(true);
        })
        .catch(() => message.error("分类加载失败"));
  }, [id, accessToken, form]);
  const handleGoBack = () => {
    void navigate("/product-category-management");
  };

  const handleSubmit = () => {
    if (!accessToken) {
      message.error("登录已失效，请重新登录");
      void navigate("/login");
      return;
    }

    void (async () => {
      try {
        const values = await form.validateFields();
        const payload = { ...values, gameName: values.gameName.trim(), name: values.name.trim() };
        if (id) await requestUpdateProductCategory(accessToken, id, payload);
        else await requestCreateProductCategory(accessToken, payload);
        message.success("业务分类已保存");
        void navigate("/product-category-management");
      } catch (error) {
        const errorMessage = error instanceof Error ? error.message : "创建失败";
        if (errorMessage.includes("required")) return;
        message.error(errorMessage);
      }
    })();
  };

  return (
    <div className="space-y-6">
      <div className="flex items-center justify-between">
        <div>
          <Typography.Title level={3} className="!mb-1">
            {id ? "编辑" : "新增"}业务分类
          </Typography.Title>
          <Typography.Paragraph className="!mb-0 !text-slate-500">
            修改平台或游戏将同步影响本分类下所有商品，历史订单保持原样。
          </Typography.Paragraph>
        </div>
        <Button icon={<ArrowLeftOutlined />} onClick={handleGoBack}>
          返回商品大类管理
        </Button>
      </div>

      <Card className="rounded-2xl border-0 shadow-sm" bodyStyle={{ padding: 24 }}>
        <Form initialValues={{ gameName: "三角洲行动" }} form={form} layout="vertical">
          <div className="grid grid-cols-1 gap-6 lg:grid-cols-[1fr_1fr]">
            <div className="space-y-6">
              <Form.Item
                name="gamePlatform"
                label="游戏平台"
                rules={[{ required: true, message: "请选择平台" }]}
              >
                <Select
                  placeholder="选择平台"
                  options={[
                    { label: "端游", value: "pc" },
                    { label: "手游", value: "mobile" }
                  ]}
                />
              </Form.Item>
              <Form.Item
                name="gameName"
                label="游戏"
                extra="选择已有游戏，或输入新游戏的完整名称。"
                rules={[{ required: true, whitespace: true, max: 60 }]}
              >
                <AutoComplete
                  options={games.map((value) => ({ value }))}
                  filterOption={(input, opt) => String(opt?.value).includes(input)}
                />
              </Form.Item>
              <Form.Item
                label="业务分类名称"
                name="name"
                rules={[{ required: true, message: "请输入业务分类名称" }]}
              >
                <Input placeholder="请输入业务分类名称" />
              </Form.Item>
            </div>
          </div>

          <div className="mt-6 flex justify-end gap-2 border-t border-slate-100 pt-4">
            <Button onClick={handleGoBack}>取消</Button>
            <Button disabled={!ready} type="primary" onClick={handleSubmit}>
              保存分类
            </Button>
          </div>
        </Form>
      </Card>
    </div>
  );
};
