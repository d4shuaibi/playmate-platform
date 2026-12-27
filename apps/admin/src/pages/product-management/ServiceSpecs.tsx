import { Form, Input } from "antd";
export function ServiceSpecs() {
  return (
    <>
      <h3>服务规格与售后保障</h3>
      <p>
        按时间服务请填写计时分钟（1 至
        1440），任务单留空。掉线、暂停和超时约定随订单保存。到时只提醒，不自动结单或收费。
      </p>
      {[
        "服务地图",
        "服务人数",
        "预计时长",
        "计时分钟",
        "掉线处理",
        "暂停规则",
        "超时处理",
        "装备损失",
        "老板失误处理",
        "保底目标",
        "物资归属",
        "保底未达处理",
        "炸单处理",
        "换人规则",
        "退款说明"
      ].map((key) => (
        <Form.Item
          rules={
            key === "计时分钟"
              ? [
                  {
                    pattern: /^(?:[1-9]\d{0,2}|1[0-3]\d{2}|14[0-3]\d|1440)$/,
                    message: "请输入 1 到 1440"
                  }
                ]
              : []
          }
          key={key}
          label={key}
          name={["serviceSpecs", key]}
        >
          <Input.TextArea autoSize={{ minRows: 1, maxRows: 4 }} maxLength={300} />
        </Form.Item>
      ))}
    </>
  );
}
