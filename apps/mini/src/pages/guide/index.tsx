import { View } from "@tarojs/components";
import Taro from "@tarojs/taro";
export default function Guide() {
  return (
    <View className="flow-page">
      {[
        [
          "下单前确认",
          "请核对服务时长、保底目标和物资归属。不同商品的约定不同，未注明的内容请先咨询客服。"
        ],
        [
          "付款与派单",
          "填写游戏 ID 和区服后付款，由客服统一安排打手。请在订单详情查看接单状态，不要提供密码、验证码或私下转账。"
        ],
        [
          "炸单与换人",
          "请保留订单号、对局截图和沟通记录。如发生炸单或需更换打手，请先联系客服协调，核实商品约定和已完成进度。"
        ],
        [
          "验收与售后",
          "核对交付结果后再确认完成。订单详情可申请退款或提交投诉，结单后可评价。处理结果可在原订单查看。"
        ]
      ].map(([title, text]) => (
        <View key={title} className="flow-card">
          <View className="flow-title">{title}</View>
          {text}
        </View>
      ))}
      <View
        className="flow-action"
        onClick={() => Taro.navigateTo({ url: "/pages/customer-service/index" })}
      >
        联系客服
      </View>
    </View>
  );
}
