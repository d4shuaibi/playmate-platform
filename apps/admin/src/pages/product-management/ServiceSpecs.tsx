import { Form, Input } from "antd";
export function ServiceSpecs() {
  return (
    <>
      <h3>服务规格与售后保障</h3>
      <p>仅展示已填写的项目，内容将随订单保存。</p>
      {[
        "服务地图",
        "服务人数",
        "预计时长",
        "保底目标",
        "物资归属",
        "保底未达处理",
        "炸单处理",
        "换人规则",
        "退款说明"
      ].map((key) => (
        <Form.Item key={key} label={key} name={["serviceSpecs", key]}>
          <Input.TextArea autoSize={{ minRows: 1, maxRows: 4 }} maxLength={300} />
        </Form.Item>
      ))}
    </>
  );
}
