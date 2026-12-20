import { View } from "@tarojs/components";
import Taro from "@tarojs/taro";
import { GUIDE_SECTIONS } from "./guide-content";

export default function Guide() {
  return (
    <View className="flow-page">
      {GUIDE_SECTIONS.map((section) => (
        <View key={section.title} className="flow-card">
          <View className="flow-title">{section.title}</View>
          {section.text}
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
